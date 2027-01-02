import {afterEach, expect, test, vi} from 'vitest'
import '../../src/components/GrampsjsAddPhotos.js'
import {render} from 'lit'
import english from '../../lang/en.json'
import {GrampsJs} from '../../src/GrampsJs.js'
import {getThumbnailUrl} from '../../src/api.js'
import {uploadPhoto} from '../../src/companionApi.js'
import {mainPictureIndex} from '../../src/pictures.js'
import {appState, mount, reply} from './companionFixtures.js'
import {
  photoRecoveryPages,
  clearPhotoReceipts,
} from '../../src/photoReceipts.js'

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
  checksum: 'synthetic-checksum',
  state: 'shown',
  actions: ['edit', 'add_person'],
  camera_date: '1982-06-02',
  people: [
    {
      link_id: 13,
      revision: 1,
      handle: 'P1',
      name: 'Ada Finch',
      state: 'shown',
      actions: ['make_main'],
    },
  ],
}
const files = ['one.jpg', 'two.heic', 'three.png'].map(
  name => new File(['image'], name)
)
const reviewLimitMessage =
  "Some of your photos are waiting for an admin. You can add more after they've been looked at."
const accountFullMessage =
  "You've used all the photo space for one account. Ask a family admin if you need more."
const noRoomMessage =
  "There's no more room for photos right now. Please tell a family admin."
const open = async (handler, rights = options, state = appState) => {
  const fetch = vi.fn((url, init) =>
    url.includes('/options?')
      ? reply(rights)
      : url.includes('state=suggested')
      ? reply({photos: []})
      : handler(url, init)
  )
  vi.stubGlobal('fetch', fetch)
  const sheet = mount('grampsjs-add-photos', {
    person: 'P1',
    grampsId: 'I1',
    appState: state,
  })
  const root = sheet.renderRoot
  await vi.waitFor(() => expect(root.querySelector('#add')).toBeTruthy())
  root.querySelector('#add').click()
  await sheet.updateComplete
  return {root, sheet, fetch}
}
afterEach(() => {
  document.body.replaceChildren()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function filePicker(root) {
  const input = root.querySelector('input[multiple]')
  const liveFiles = []
  let value = ''
  Object.defineProperties(input, {
    files: {get: () => liveFiles},
    value: {
      get: () => value,
      set: next => {
        value = next
        if (!next) liveFiles.length = 0
      },
    },
  })
  return selection => {
    const next = selection.map(file => file.name).join(',')
    if (value === next) return
    value = next
    liveFiles.splice(0, liveFiles.length, ...selection)
    input.dispatchEvent(new Event('change'))
    expect(input.value).toBe('')
    expect(liveFiles).toHaveLength(0)
  }
}

const rowNames = root =>
  Array.from(root.querySelectorAll('article strong'), name => name.textContent)

test('lists and uploads every file in picker order after the live list is reset', async () => {
  const send = vi.fn(() => reply(photo))
  const {root} = await open(send)
  filePicker(root)(files)
  await vi.waitFor(() =>
    expect(rowNames(root)).toEqual(files.map(file => file.name))
  )
  await vi.waitFor(() =>
    expect(send.mock.calls.map(([, init]) => init.body)).toEqual(files)
  )
})

test('the reset lets the same file be chosen again without adding a duplicate', async () => {
  const send = vi.fn(() => reply(photo))
  const {root, sheet} = await open(send)
  const choose = vi.spyOn(sheet, '_choose')
  const pick = filePicker(root)
  pick([files[0]])
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  pick([files[0]])
  expect(choose).toHaveBeenCalledTimes(2)
  await choose.mock.results[1].value
  expect(rowNames(root)).toEqual(['one.jpg'])
  expect(send).toHaveBeenCalledOnce()
})

test('a slow first file shows waiting and prompts before leaving the sheet', async () => {
  const send = vi.fn(() => reply(photo))
  const {root, sheet} = await open(send)
  const read = Promise.withResolvers()
  const bytes = await files[0].arrayBuffer()
  vi.spyOn(files[0], 'arrayBuffer').mockReturnValueOnce(read.promise)
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const choosing = sheet._choose([files[0]])
  const leave = new Event('beforeunload', {cancelable: true})
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(true)
  await sheet.updateComplete
  expect(root.querySelector('main').textContent).toContain('Waiting to send')
  root.querySelector('#done').click()
  expect(confirm).toHaveBeenCalledOnce()
  expect(root.querySelector('dialog').open).toBe(true)
  read.resolve(bytes)
  await choosing
  await vi.waitFor(() => expect(sheet._unfinished).toBe(false))
  expect(send).toHaveBeenCalledOnce()
  expect(root.querySelector('main').textContent).not.toContain(
    'Waiting to send'
  )
})

test('a hashed row appears while the next file is still being hashed', async () => {
  const {root, sheet} = await open(() => reply(photo))
  const pending = Promise.withResolvers()
  const realDigest = crypto.subtle.digest.bind(crypto.subtle)
  let secondDigest
  const digest = vi
    .spyOn(crypto.subtle, 'digest')
    .mockImplementationOnce(realDigest)
    .mockImplementationOnce((algorithm, bytes) => {
      secondDigest = realDigest(algorithm, bytes)
      return pending.promise
    })
  const choosing = sheet._choose(files.slice(0, 2))
  await vi.waitFor(() => expect(digest).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(rowNames(root)).toEqual(['one.jpg']))
  pending.resolve(await secondDigest)
  await choosing
  await sheet.updateComplete
  expect(rowNames(root)).toEqual(['one.jpg', 'two.heic'])
})

test('overlapping picker selections upload each distinct file once', async () => {
  const send = vi.fn(() => reply(photo))
  const {root, sheet} = await open(send)
  const choose = vi.spyOn(sheet, '_choose')
  const read = Promise.withResolvers()
  const bytes = await files[0].arrayBuffer()
  vi.spyOn(files[0], 'arrayBuffer').mockReturnValueOnce(read.promise)
  const pick = filePicker(root)
  pick(files.slice(0, 2))
  pick([files[0], files[2]])
  await choose.mock.results[1].value
  read.resolve(bytes)
  await choose.mock.results[0].value
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  expect(rowNames(root)).toEqual(['one.jpg', 'three.png', 'two.heic'])
  expect(send.mock.calls.map(([, init]) => init.body)).toEqual([
    files[0],
    files[2],
    files[1],
  ])
})

test('sign-in offers a return to the interrupted page for this account alone and sign-out clears it', async () => {
  const auth = {...appState.auth, claims: {sub: 'iris', tree: 'tree'}}
  const {sheet} = await open(() => new Promise(() => {}), options, {
    ...appState,
    auth,
  })
  await sheet._choose(files)
  sheet.remove()
  expect(photoRecoveryPages(auth)).toEqual([{id: 'I1'}])
  const host = document.createElement('div')
  const state = {...appState, auth, path: {page: 'home'}}
  render(
    GrampsJs.prototype._renderPhotoRecovery.call({appState: state, _: s => s}),
    host
  )
  expect(host.querySelector('a').textContent).toBe("Open the person's page")
  expect(host.querySelector('a').getAttribute('href')).toBe('/person/I1')
  expect(
    photoRecoveryPages({...auth, claims: {sub: 'ash', tree: 'tree'}})
  ).toEqual([])
  expect(
    photoRecoveryPages({...auth, claims: {sub: 'iris', tree: 'other'}})
  ).toEqual([])
  clearPhotoReceipts()
  expect(photoRecoveryPages(auth)).toEqual([])
})

test('a lost reply checks the original upload before retrying and never posts it twice', async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(() => reply(photo))
  const {sheet, root} = await open(send)
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  expect(root.textContent).toContain('Check whether your photo arrived')
  root.querySelector('[data-retry]').click()
  await vi.waitFor(() => expect(root.textContent).toContain('On the page now'))
  const id = new URL(send.mock.calls[0][0], location.href).searchParams.get(
    'upload_id'
  )
  expect(send.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
    [send.mock.calls[0][0], 'POST'],
    ['/companion/api/photos/uploads/' + id, 'GET'],
  ])
})

test('reopening the sheet and choosing a finished file again shows its result without sending twice', async () => {
  const send = vi.fn(() => reply(photo))
  const {sheet, root} = await open(send)
  await sheet._choose([files[0]])
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  root.querySelector('#done').click()
  await sheet.updateComplete
  root.querySelector('#add').click()
  await sheet._choose([files[0]])
  await sheet.updateComplete
  expect(send).toHaveBeenCalledOnce()
  expect(root.querySelector('article').textContent).toContain('On the page now')
})

test('the interruption notice stays visible outside the sheet and has a way to dismiss an unsent file', async () => {
  const {sheet, root} = await open(() => reply({code: 'too_large'}, 413))
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  vi.stubGlobal('confirm', () => true)
  root.querySelector('#done').click()
  await sheet.updateComplete
  expect(root.querySelector('#interrupted').textContent).toContain(
    'Check your photos'
  )
  root.querySelector('#add').click()
  await sheet.updateComplete
  root.querySelector('[data-discard]').click()
  await sheet.updateComplete
  expect(root.querySelector('article')).toBeNull()
  expect(root.querySelector('[role=status]').textContent).toContain(
    'You skipped this photo'
  )
})

test('a double tap on retry cannot requeue the same in-flight row', async () => {
  let finish
  const send = vi
    .fn()
    .mockImplementationOnce(() => reply({code: 'cleaner_unavailable'}, 503))
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    .mockImplementation(() => reply(photo))
  const {sheet, root} = await open(send)
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  const retry = root.querySelector('[data-retry]')
  retry.click()
  retry.click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  finish(await reply(photo))
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  expect(send).toHaveBeenCalledTimes(2)
  expect(
    root.querySelector('[role=status]').textContent.match(/On the page now/g)
  ).toHaveLength(1)
})

const thumbnail = () =>
  getThumbnailUrl(photo.handle, 100, false, photo.checksum)

test.each([true, false])(
  'replaces an unreadable HEIC preview with the server thumbnail (upload finished first: %s)',
  async finishedFirst => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const upload = Promise.withResolvers()
    const {sheet, root} = await open(() => upload.promise)
    await sheet._choose([files[1]])
    await sheet.updateComplete
    const preview = () => root.querySelector('article img')
    const image = preview()
    expect(image.src).toMatch(/^blob:/)
    const finish = async () => {
      upload.resolve(await reply(photo))
      await vi.waitFor(() => expect(sheet._busy).toBe(false))
    }
    if (finishedFirst) {
      await finish()
      expect(preview()).toBe(image)
      expect(preview().src).toMatch(/^blob:/)
    }
    image.dispatchEvent(new Event('error'))
    await sheet.updateComplete
    expect(revoke).toHaveBeenCalledWith(image.src)
    if (!finishedFirst) {
      expect(root.querySelector('article .tile')).toBeTruthy()
      await finish()
    }
    expect(preview().getAttribute('src')).toBe(thumbnail())
    expect(preview().alt).toBe('')
    sheet.remove()
    expect(revoke).toHaveBeenCalledOnce()
  }
)

test('a failed server thumbnail stays gray on subsequent renders', async () => {
  const {sheet, root} = await open(() => reply(photo))
  await sheet._choose([files[1]])
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  root.querySelector('article img').dispatchEvent(new Event('error'))
  await sheet.updateComplete
  const image = root.querySelector('article img')
  expect(image.getAttribute('src')).toBe(thumbnail())
  image.dispatchEvent(new Event('error'))
  await sheet.updateComplete
  expect(root.querySelector('article .tile')).toBeTruthy()
  sheet.requestUpdate()
  await sheet.updateComplete
  expect(root.querySelector('article img')).toBeNull()
})

test('a failed status check never resends the file and keeps the original upload ID', async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => reply({code: 'cleaner_unavailable'}, 503))
    .mockImplementation(() => reply(photo))
  const {sheet, root} = await open(send)
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  root.querySelector('[data-retry]').click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  root.querySelector('[data-retry]').click()
  await vi.waitFor(() => expect(root.textContent).toContain('On the page now'))
  expect(send.mock.calls.map(([, init]) => init.method)).toEqual([
    'POST',
    'GET',
    'GET',
  ])
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[2][0])
})

test('phone lock pauses new sends and the page announces their results on return', async () => {
  let finish
  const send = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    .mockImplementation(() => reply(photo))
  const {sheet, root} = await open(send)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  sheet._choose(files.slice(0, 2))
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  finish(await reply(photo))
  await vi.waitFor(() => expect(root.textContent).toContain('On the page now'))
  expect(send).toHaveBeenCalledOnce()
  expect(root.querySelector('[role=status]').textContent).not.toContain(
    'one.jpg'
  )
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  await vi.waitFor(() =>
    expect(root.querySelector('[role=status]').textContent).toContain(
      'two.heic'
    )
  )
  expect(
    root.querySelector('[role=status]').textContent.match(/one.jpg/g)
  ).toHaveLength(1)
})

test('the same account can check an interrupted batch after signing in again', async () => {
  const account = sub => ({
    ...appState,
    auth: {...appState.auth, claims: {sub, tree: 'tree'}},
  })
  const send = vi.fn(() => new Promise(() => {}))
  const {sheet} = await open(send, options, account('iris'))
  sheet._choose(files.slice(0, 2))
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  const id = new URL(send.mock.calls[0][0], location.href).searchParams.get(
    'upload_id'
  )
  sheet.remove()
  expect(send.mock.calls[0][1].signal.aborted).toBe(true)
  const other = await open(send, options, account('ash'))
  expect(other.root.textContent).not.toContain('one.jpg')
  other.sheet.remove()
  const restored = await open(() => reply(photo), options, account('iris'))
  expect(restored.root.textContent).toContain('one.jpg')
  expect(restored.root.textContent).toContain('two.heic')
  expect(restored.root.textContent).toContain('Choose this photo again.')
  expect(restored.root.querySelector('article img')).toBeNull()
  restored.root.querySelector('[data-retry]').click()
  await vi.waitFor(() =>
    expect(restored.root.textContent).toContain('On the page now')
  )
  expect(restored.root.querySelector('article img').getAttribute('src')).toBe(
    thumbnail()
  )
  expect(
    restored.fetch.mock.calls
      .filter(([url]) => url.includes('/uploads/'))
      .map(([url]) => url)
  ).toEqual(['/companion/api/photos/uploads/' + id])
  expect(
    restored.fetch.mock.calls.some(([, init]) => init.method === 'POST')
  ).toBe(false)
})

test('a failed tile warns before leaving, and closing releases every preview and restores focus', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  const {sheet, root} = await open(() =>
    reply({code: 'cleaner_unavailable'}, 503)
  )
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('[data-retry]')).toBeTruthy()
  )
  const url = root.querySelector('article img').src
  root.querySelector('#done').click()
  expect(confirm).toHaveBeenCalledOnce()
  expect(root.querySelector('dialog').open).toBe(true)
  root.querySelector('#done').click()
  await sheet.updateComplete
  expect(root.querySelector('dialog').open).toBe(false)
  expect(revoke).toHaveBeenCalledWith(url)
  expect(root.activeElement).toBe(root.querySelector('#add'))
})

test('a native close interrupts the transfer, frees previews and leaves a recovery notice', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const send = vi.fn(() => new Promise(() => {}))
  const {sheet, root} = await open(send)
  sheet._choose([files[0]])
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  const dialog = root.querySelector('dialog')
  dialog.close()
  dialog.dispatchEvent(new Event('close'))
  await sheet.updateComplete
  expect(send.mock.calls[0][1].signal.aborted).toBe(true)
  expect(revoke).toHaveBeenCalledOnce()
  expect(root.textContent).toContain('Check your photos')
})

test('Back can keep the sheet open and a repeat selection cannot start a second transfer', async () => {
  const send = vi.fn(() => new Promise(() => {}))
  const {sheet, root} = await open(send)
  sheet._choose([files[0]])
  sheet._choose([files[0]])
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(root.querySelectorAll('article')).toHaveLength(1)
  expect(root.querySelectorAll('md-filled-button')).toHaveLength(1)
  vi.stubGlobal(
    'confirm',
    vi.fn(() => false)
  )
  window.dispatchEvent(new PopStateEvent('popstate', {state: null}))
  expect(root.querySelector('dialog').open).toBe(true)
  expect(send.mock.calls[0][1].signal.aborted).toBe(false)
})

test('a stalled phone transfer has a deadline and a late reply cannot restart a closed batch', async () => {
  const send = vi.fn(() => new Promise(() => {}))
  const {sheet, root} = await open(send)
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const deadline = new AbortController()
  timeout.mockReturnValueOnce(deadline.signal)
  sheet._choose([files[0]])
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(timeout).toHaveBeenCalledWith(600000)
  expect(root.querySelector('progress')).toBeTruthy()
  deadline.abort()
  expect(send.mock.calls[0][1].signal.aborted).toBe(true)
})

test('a guest never reads photo options and a role change cancels outstanding reads', async () => {
  const fetch = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  const guest = {...appState, permissions: {canViewPrivate: false}}
  const sheet = mount('grampsjs-add-photos', {person: 'P1', appState: guest})
  await sheet.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  sheet.appState = appState
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  sheet.appState = guest
  await sheet.updateComplete
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
})

test.each([true, false])(
  'loads options once after person and visibility are known (person first: %s)',
  async personFirst => {
    const fetch = vi.fn(url =>
      url.includes('/options?') ? reply(options) : reply({photos: []})
    )
    vi.stubGlobal('fetch', fetch)
    const initial = {...appState, hiddenPhotos: null, photoStatus: 'pending'}
    const sheet = mount('grampsjs-add-photos', {
      person: personFirst ? 'P1' : '',
      appState: initial,
    })
    await sheet.updateComplete
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fetch).not.toHaveBeenCalled()
    sheet.appState = {
      ...initial,
      hiddenPhotos: {handles: ['M1'], checksums: []},
      photoStatus: 'ready',
    }
    await sheet.updateComplete
    if (!personFirst) {
      expect(fetch).not.toHaveBeenCalled()
      sheet.person = 'P1'
    }
    await vi.waitFor(() =>
      expect(sheet.renderRoot.querySelector('#add')).toBeTruthy()
    )
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/companion/api/photos/options?person=P1',
      '/companion/api/photos?person=P1&state=suggested',
    ])
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(false)
  }
)

test.each([true, false])(
  'uses fresh options and suggestions when visibility changes at startup (hidden: %s)',
  async hidden => {
    let isHidden = !hidden
    const fetch = vi.fn(url =>
      url.includes('/options?')
        ? reply({...options, can_choose_main: !isHidden})
        : reply({photos: isHidden ? [] : [photo]})
    )
    vi.stubGlobal('fetch', fetch)
    const visibility = handles => ({handles, checksums: []})
    const sheet = mount('grampsjs-add-photos', {
      person: 'P1',
      appState: {
        ...appState,
        hiddenPhotos: visibility(hidden ? [] : ['M1']),
        photoStatus: 'pending',
      },
    })
    await sheet.updateComplete
    await new Promise(resolve => setTimeout(resolve, 0))
    isHidden = hidden
    sheet.appState = {
      ...appState,
      hiddenPhotos: visibility(hidden ? ['M1'] : []),
      photoStatus: 'ready',
    }
    await vi.waitFor(() => {
      expect(sheet._options?.can_choose_main).toBe(!hidden)
      expect(
        sheet.renderRoot.querySelectorAll('grampsjs-photo-actions')
      ).toHaveLength(hidden ? 0 : 1)
    })
    expect(
      fetch.mock.calls.filter(([url]) => url.includes('/options?'))
    ).toHaveLength(1)
  }
)

test.each([
  ['failed', 503],
  [undefined, undefined],
])(
  'opens Add Photo when first visibility ends as %s and supports refresh',
  async (photoStatus, statusCode) => {
    const fetch = vi.fn(url =>
      url.endsWith('/photos/hidden')
        ? reply({}, statusCode)
        : url.includes('/options?')
        ? reply(options)
        : reply({photos: []})
    )
    vi.stubGlobal('fetch', fetch)
    const sheet = mount('grampsjs-add-photos', {
      person: 'P1',
      appState: {
        ...appState,
        auth: {...appState.auth, session: {}},
        photoStatus: 'pending',
      },
    })
    await sheet.updateComplete
    window.dispatchEvent(new Event('db:changed'))
    await sheet._refresh()
    expect(fetch).not.toHaveBeenCalled()
    const root = Object.create(GrampsJs.prototype)
    root.appState = sheet.appState
    if (statusCode) {
      root._photoSession = root.appState.auth.session
      await root._refreshHiddenPhotos()
    } else root.appState = {...root.appState, photoStatus: undefined}
    expect(root.appState.photoStatus).toBe(photoStatus)
    sheet.appState = root.appState
    await vi.waitFor(() =>
      expect(sheet.renderRoot.querySelector('#add')).toBeTruthy()
    )
    const requests = () =>
      fetch.mock.calls.filter(([url]) => url.includes('/options?'))
    expect(requests()).toHaveLength(1)
    await sheet._refresh()
    expect(requests()).toHaveLength(2)
    window.dispatchEvent(new Event('db:changed'))
    await vi.waitFor(() => expect(requests()).toHaveLength(3))
  }
)

test('refreshes options for the new person and account and ignores old replies', async () => {
  const requests = []
  const fetch = vi.fn((url, {signal}) => {
    if (!url.includes('/options?')) return reply({photos: []})
    const response = Promise.withResolvers()
    requests.push({url, signal, ...response})
    return response.promise
  })
  vi.stubGlobal('fetch', fetch)
  const sheet = mount('grampsjs-add-photos', {person: 'P1'})
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  sheet.person = 'P2'
  await vi.waitFor(() => expect(requests).toHaveLength(2))
  const nextReader = {
    ...appState,
    auth: {getValidAccessToken: async () => 'other-synthetic-token'},
  }
  sheet.appState = nextReader
  await vi.waitFor(() => expect(requests).toHaveLength(3))
  sheet.appState = {
    ...nextReader,
    permissions: {...appState.permissions, canEdit: true},
  }
  await sheet.updateComplete
  expect(requests.map(({url}) => new URL(url, location.href).search)).toEqual([
    '?person=P1',
    '?person=P2',
    '?person=P2',
  ])
  expect(requests.map(({signal}) => signal.aborted)).toEqual([
    true,
    true,
    false,
  ])
  requests[2].resolve(
    reply({...options, can_add: false, reason: 'daily_limit'})
  )
  await vi.waitFor(() =>
    expect(sheet.renderRoot.querySelector('#reason')).toBeTruthy()
  )
  requests.slice(0, 2).forEach(({resolve}) => resolve(reply(options)))
  // Let the canceled transport replies finish after the current answer.
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(sheet.renderRoot.querySelector('#add')).toBeNull()
  expect(sheet.renderRoot.querySelector('#reason')).toBeTruthy()
  expect(
    fetch.mock.calls.filter(([url]) => url.includes('state=suggested'))
  ).toHaveLength(1)
  expect(requests).toHaveLength(3)
})

test('a late reply after closing cannot send the next file or announce the previous one', async () => {
  let finish
  const send = vi.fn(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  const {sheet, root} = await open(send)
  sheet._choose(files.slice(0, 2))
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  vi.stubGlobal('confirm', () => true)
  root.querySelector('#done').click()
  finish(await reply(photo))
  await sheet.updateComplete
  expect(send).toHaveBeenCalledOnce()
  expect(root.textContent).not.toContain('On the page now')
  expect(root.textContent).toContain('Check your photos')
})

test('an unsaved description warns on Back and a saved detail gives one result', async () => {
  const {sheet, root} = await open(() => reply(photo))
  sheet._choose([files[0]])
  await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
  const field = root.querySelector('md-outlined-text-field[label=Description]')
  field.value = 'Garden'
  field.dispatchEvent(new Event('input'))
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  window.dispatchEvent(new PopStateEvent('popstate', {state: null}))
  expect(confirm).toHaveBeenCalledOnce()
  expect(root.querySelector('dialog').open).toBe(true)
  root
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
  await vi.waitFor(() =>
    expect(root.querySelector('[role=status]').textContent).toContain(
      'Details saved'
    )
  )
  expect(
    root.querySelector('[role=status]').textContent.match(/Details saved/g)
  ).toHaveLength(1)
})

test('closing after options change returns focus to the remaining photo message', async () => {
  const {sheet, root} = await open(() => reply(photo))
  sheet._options = {enabled: true, can_add: false, reason: 'daily_limit'}
  await sheet.updateComplete
  root.querySelector('#done').click()
  await sheet.updateComplete
  expect(root.activeElement?.textContent).toContain('today')
})

test('explains the review limit when photo options disallow adding', async () => {
  vi.stubGlobal('fetch', url =>
    url.endsWith('/photos/options?person=P1')
      ? reply({...options, can_add: false, reason: 'review_limit'})
      : reply({photos: []})
  )
  const sheet = mount('grampsjs-add-photos', {person: 'P1'})
  const root = sheet.renderRoot
  await vi.waitFor(() => expect(root.querySelector('#reason')).toBeTruthy())
  expect(root.querySelector('#reason').textContent.trim()).toBe(
    reviewLimitMessage
  )
  expect(root.querySelector('#add')).toBeNull()
  expect(english[reviewLimitMessage]).toBe(reviewLimitMessage)
})

test.each([
  ['review_limit', 429, reviewLimitMessage, false],
  ['review_limit', 429, reviewLimitMessage, true],
  ['account_full', 507, accountFullMessage, true],
])(
  'keeps the file for retry after %s (%i, %s, checking a lost reply: %s)',
  async (code, status, message, checkFirst) => {
    const send = vi.fn()
    if (checkFirst) send.mockRejectedValueOnce(new Error('offline'))
    send
      .mockImplementationOnce(() => reply({error: code}, status))
      .mockImplementation(() => reply(photo))
    const {root, sheet} = await open((url, init) =>
      init.method === 'POST' ? send(url, init) : reply({}, 404)
    )
    filePicker(root)([files[0]])
    if (checkFirst) {
      await vi.waitFor(() =>
        expect(root.querySelector('article')?.textContent).toContain(
          'Check whether your photo arrived.'
        )
      )
      await vi.waitFor(() => expect(sheet._busy).toBe(false))
      root.querySelector('[data-retry]').click()
    }
    await vi.waitFor(() =>
      expect(root.querySelector('article')?.textContent).toContain(message)
    )
    await vi.waitFor(() => expect(sheet._busy).toBe(false))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(send).toHaveBeenCalledTimes(checkFirst ? 2 : 1)
    root.querySelector('[data-retry]').click()
    await vi.waitFor(() =>
      expect(root.textContent).toContain('On the page now')
    )
    expect(send).toHaveBeenCalledTimes(checkFirst ? 3 : 2)
    expect(send.mock.lastCall[0]).toBe(send.mock.calls[0][0])
    expect(send.mock.lastCall[1].body).toBe(files[0])
  }
)

test('explains the review limit from adding a tag without retrying', async () => {
  const addTag = vi.fn(() => reply({error: 'review_limit'}, 429))
  const {root} = await open((url, init) =>
    url === '/companion/api/photos/7/people' ? addTag(url, init) : reply(photo)
  )
  filePicker(root)([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('grampsjs-form-select-object')).toBeTruthy()
  )
  root.querySelector('grampsjs-form-select-object').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{handle: 'P2'}]},
    })
  )
  await vi.waitFor(() =>
    expect(root.querySelector('form [role=alert]')?.textContent).toBe(
      reviewLimitMessage
    )
  )
  expect(addTag).toHaveBeenCalledOnce()
  expect(JSON.parse(addTag.mock.lastCall[1].body)).toEqual({person: 'P2'})
  expect(rowNames(root)).toEqual([files[0].name])
})

test('a failed options refresh keeps the open sheet usable and a failed suggestion read keeps the page', async () => {
  const {sheet, root} = await open(() => reply(photo))
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
  await sheet._load()
  await sheet.updateComplete
  expect(root.querySelector('#add')).toBeTruthy()
  expect(root.querySelector('dialog').open).toBe(true)
  expect(root.querySelector('#choose')).toBeTruthy()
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
  const failedTile = root.querySelector('article:nth-of-type(2)')
  const retry = failedTile.querySelector('[data-retry]')
  expect(failedTile.textContent).toContain(files[1].name)
  expect(failedTile.textContent).toContain(
    'We could not prepare this photo right now.'
  )
  expect(retry.textContent.trim()).toBe('Try again')
  expect(root.querySelectorAll('[role=status]')).toHaveLength(1)
  expect(
    root.querySelector('[role=status]').textContent.match(/one.jpg/g)
  ).toHaveLength(1)
  root
    .querySelector('article:nth-of-type(2) img')
    .dispatchEvent(new Event('error'))
  await sheet.updateComplete
  expect(root.querySelector('article:nth-of-type(2) img')).toBeNull()
  retry.click()
  await vi.waitFor(() => expect(root.querySelector('[data-retry]')).toBeNull())
  expect(send.mock.calls.map(([, init]) => init.body)).toEqual([
    ...files,
    files[1],
  ])
  const uploadId = index =>
    new URLSearchParams(send.mock.calls[index][0].split('?')[1]).get(
      'upload_id'
    )
  expect(uploadId(1)).toBeTruthy()
  expect(uploadId(3)).toBe(uploadId(1))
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
  ['no_room', noRoomMessage, 507],
  ['account_full', accountFullMessage, 507],
  ['too_large', '25 MB'],
  ['not_a_picture', 'picture'],
  ['daily_limit', 'today'],
  ['taken_down', 'admin'],
])('explains %s on the failed tile', async (code, message, status = 403) => {
  const {root, sheet} = await open(() => reply({code}, status), {
    ...options,
    own_page: false,
  })
  expect(root.querySelector('#add').textContent).toContain('Add a photo')
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('article')?.textContent).toContain(message)
  )
  expect(root.querySelector('[data-retry]')).toBeTruthy()
  if (code === 'no_room') expect(english[message]).toBe(message)
})

test('explains when account space prevents adding photos', async () => {
  vi.stubGlobal('fetch', url =>
    url.includes('/options?')
      ? reply({enabled: true, can_add: false, reason: 'account_full'})
      : reply({photos: []})
  )
  const {renderRoot: root} = mount('grampsjs-add-photos', {person: 'P1'})
  await vi.waitFor(() =>
    expect(root.querySelector('#reason')?.textContent).toContain(
      accountFullMessage
    )
  )
  expect(root.querySelector('#add')).toBeNull()
  expect(english[accountFullMessage]).toBe(accountFullMessage)
})

test.each([
  null,
  {enabled: false},
  {enabled: true, can_add: false, reason: 'not_close_family'},
])('hides the button for unavailable options %j', async rights => {
  vi.stubGlobal('fetch', () => reply(rights, rights ? 200 : 404))
  const sheet = mount('grampsjs-add-photos', {
    person: 'P1',
    appState: {...appState, auth: {...appState.auth, session: {}}},
  })
  await vi.waitFor(() => expect(sheet._options).not.toBeUndefined())
  expect(sheet.renderRoot.querySelector('#add')).toBeNull()
  if (rights?.enabled)
    expect(sheet.renderRoot.textContent).toContain('Only close family')
})

test('an unknown person hides the button while another person can add photos in the same session', async () => {
  const fetch = vi.fn(url => {
    if (url.endsWith('/photos/options?person=unknown')) return reply({}, 404)
    if (url.endsWith('/photos/options?person=P1')) return reply(options)
    return reply({photos: []})
  })
  vi.stubGlobal('fetch', fetch)
  const sheet = mount('grampsjs-add-photos', {
    person: 'unknown',
    appState: {...appState, auth: {...appState.auth, session: {}}},
  })
  await vi.waitFor(() => expect(sheet._options).toBeNull())
  expect(sheet.renderRoot.querySelector('#add')).toBeNull()

  sheet.person = 'P1'
  await vi.waitFor(() =>
    expect(sheet.renderRoot.querySelector('#add')).toBeTruthy()
  )
})

test('an explicit main picture beats the document heuristic', () => {
  expect(
    mainPictureIndex(
      [
        {attribute_list: [{private: true, type: 'Main picture', value: '1'}]},
        {},
      ],
      [
        {mime: 'image/jpeg', desc: 'Census'},
        {mime: 'image/jpeg', desc: 'Ada'},
      ]
    )
  ).toBe(0)
})

test('only the private link attribute overrides the portrait guess', () => {
  const media = [{mime: 'image/jpeg', desc: 'Census'}, {mime: 'image/jpeg'}]
  const attribute = {type: {string: 'Main picture'}, value: '1', private: true}
  expect(mainPictureIndex([{attribute_list: [attribute]}, {}], media)).toBe(0)
  expect(mainPictureIndex([{main: true}, {}], media)).toBe(1)
  expect(
    mainPictureIndex(
      [{attribute_list: [{...attribute, value: '0'}]}, {}],
      media
    )
  ).toBe(1)
  expect(
    mainPictureIndex(
      [{attribute_list: [{...attribute, private: false}]}, {}],
      media
    )
  ).toBe(1)
})

test('refreshes open suggestions on a visibility change and drops only withdrawn cards', async () => {
  const offered = [photo, {...photo, id: 8, handle: 'M2'}]
  const fetch = vi.fn(url =>
    url.includes('/options?') ? reply(options) : reply({photos: offered})
  )
  vi.stubGlobal('fetch', fetch)
  const hiddenPhotos = {handles: ['M1', 'M2'], checksums: []}
  const sheet = mount('grampsjs-add-photos', {
    person: 'P1',
    appState: {...appState, hiddenPhotos},
  })
  const cards = () => [
    ...sheet.renderRoot.querySelectorAll('grampsjs-photo-actions'),
  ]
  await vi.waitFor(() => expect(cards()).toHaveLength(2))
  expect(cards()[0].renderRoot.querySelector('img')).toBeTruthy()
  offered.shift()
  sheet.appState = {
    ...appState,
    hiddenPhotos: {...hiddenPhotos, checksums: ['down']},
  }
  await vi.waitFor(() => expect(cards()).toHaveLength(1))
  expect(cards()[0].suggestion.handle).toBe('M2')
  expect(cards()[0].renderRoot.querySelector('img')).toBeTruthy()
  expect(
    fetch.mock.calls.filter(([url]) => url.includes('state=suggested'))
  ).toHaveLength(2)
})

test('a suggestion lets a relative agree or leave it open without a vote', async () => {
  const suggestion = {
    ...photo,
    state: 'suggested',
    people: [{...photo.people[0], state: 'suggested', actions: ['agree']}],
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
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({link_id: 13})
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
    {person: 'P1', link_id: 13},
  ])
  expect(writes[0][1].headers['Idempotency-Key']).not.toBe(
    writes[1][1].headers['Idempotency-Key']
  )
})

test('unlinks the selected row when two links point to the same person', async () => {
  const person = {...photo.people[0], handle: 'P2', actions: ['unlink']}
  const linkedPhoto = {
    ...photo,
    people: [
      ...photo.people,
      {...person, link_id: 20, revision: 1},
      {...person, link_id: 21, revision: 3},
    ],
  }
  const {sheet, root, fetch} = await open((url, init) =>
    reply(init.method === 'DELETE' ? photo : linkedPhoto)
  )
  sheet._choose([files[0]])
  const removeButtons = () =>
    [...root.querySelectorAll('form md-text-button')].filter(
      button => button.textContent.trim() === 'Remove'
    )
  await vi.waitFor(() => expect(removeButtons()).toHaveLength(2))
  removeButtons()[1].click()
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/companion/api/photos/7/people/P2?revision=3&link_id=21',
      expect.objectContaining({method: 'DELETE', body: undefined})
    )
  )
})

test('a stale unlink shows the server message and reloads the tag before retry', async () => {
  const person = {
    ...photo.people[0],
    handle: 'P2',
    name: 'Robin Vale',
    link_id: 21,
    revision: 3,
    actions: ['unlink'],
  }
  const linkedPhoto = {...photo, people: [...photo.people, person]}
  const message = 'Robin’s tag has changed. Check the updated photo.'
  const {sheet, root, fetch} = await open((url, {method}) => {
    if (method === 'GET' && url.endsWith('/photos/7'))
      return reply({
        ...photo,
        people: [...photo.people, {...person, name: 'Robin Wren', revision: 4}],
      })
    if (method === 'DELETE')
      return url.includes('revision=4')
        ? reply(photo)
        : reply({code: 'conflict', message}, 409)
    return reply(linkedPhoto)
  })
  await sheet._choose([files[0]])
  const remove = () =>
    [...root.querySelectorAll('form md-text-button')].find(
      button => button.textContent.trim() === 'Remove'
    )
  await vi.waitFor(() => expect(remove()).toBeTruthy())
  remove().click()
  await vi.waitFor(() => {
    expect(root.querySelector('article [role=alert]').textContent).toBe(message)
    expect(root.querySelector('article').textContent).toContain('Robin Wren')
  })
  remove().click()
  await vi.waitFor(() => expect(remove()).toBeUndefined())
  expect(
    fetch.mock.calls
      .filter(([url]) => url.includes('/photos/7'))
      .map(([url, {method}]) => [method, url])
  ).toEqual([
    ['DELETE', '/companion/api/photos/7/people/P2?revision=3&link_id=21'],
    ['GET', '/companion/api/photos/7'],
    ['DELETE', '/companion/api/photos/7/people/P2?revision=4&link_id=21'],
  ])
})

test('same file metadata with different bytes sends both, including after reopening', async () => {
  const send = vi.fn(() => reply(photo))
  const {sheet, root} = await open(send)
  const file = bytes => new File([bytes], 'IMG.jpg', {lastModified: 1})
  const first = file('a')
  const second = file('b')
  await sheet._choose([first, second, file('a')])
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  expect(send.mock.calls.map(([, init]) => init.body)).toEqual([first, second])
  root.querySelector('#done').click()
  await sheet.updateComplete
  root.querySelector('#add').click()
  await sheet._choose([file('a'), file('b'), file('c')])
  await vi.waitFor(() => expect(sheet._busy).toBe(false))
  expect(send).toHaveBeenCalledTimes(3)
  expect(send.mock.calls[2][1].body.size).toBe(1)
})

test('each upload request gets ten minutes and long waits show a message', async () => {
  const send = vi
    .fn()
    .mockImplementationOnce(() => reply({state: 'processing'}, 202))
    .mockImplementationOnce(() => reply({code: 'send_again'}, 410))
    .mockImplementationOnce(() => new Promise(() => {}))
  const {sheet, root} = await open(send)
  const timeouts = vi.spyOn(AbortSignal, 'timeout')
  const timers = vi.spyOn(globalThis, 'setTimeout')
  await sheet._choose(files.slice(0, 2))
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3), {timeout: 2500})
  const [sending, queued] = root.querySelectorAll('article')
  expect(sending.querySelector('progress')).toBeTruthy()
  expect(sending.querySelector('p').textContent.trim()).toBe('Sending')
  expect(queued.querySelector('progress')).toBeNull()
  expect(queued.querySelector('p').textContent.trim()).toBe('Waiting to send')
  expect(timeouts.mock.calls.filter(([ms]) => ms === 600000)).toHaveLength(3)
  expect(new Set(send.mock.calls.map(([, init]) => init.signal)).size).toBe(3)
  const slow = timers.mock.calls.find(([, ms]) => ms === 20000)
  expect(slow).toBeTruthy()
  slow[0]()
  await sheet.updateComplete
  expect(sending.querySelector('p').textContent.trim()).toBe(
    'Large photos can take a few minutes.'
  )
})

test('has a translatable sending label', () => {
  expect(english.Sending).toBe('Sending')
})

test('the receipt links using only the name from the time of sending', async () => {
  const auth = {...appState.auth, claims: {sub: 'iris', tree: 'tree'}}
  const {sheet} = await open(() => new Promise(() => {}), options, {
    ...appState,
    auth,
  })
  sheet.personName = 'Iris Finch'
  await sheet._choose([files[0]])
  sheet.personName = 'Other'
  sheet.remove()
  const host = document.createElement('div')
  render(
    GrampsJs.prototype._renderPhotoRecovery.call({
      appState: {...appState, auth, path: {page: 'home'}},
      _: s => s,
    }),
    host
  )
  const link = host.querySelector('a')
  expect(link.textContent).toBe('Iris Finch')
  expect(link.getAttribute('href')).toBe('/person/I1')
})

test('token acquisition does not use up the upload deadline', async () => {
  let authorize
  const auth = {
    getValidAccessToken: () =>
      new Promise(resolve => {
        authorize = resolve
      }),
  }
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  vi.stubGlobal('fetch', () => reply(photo))
  const sending = uploadPhoto(auth, 'P1', files[0], crypto.randomUUID())
  await vi.waitFor(() => expect(authorize).toBeTruthy())
  expect(timeout).not.toHaveBeenCalledWith(600000)
  authorize('synthetic')
  expect(await sending).toEqual(photo)
  expect(timeout).toHaveBeenCalledWith(600000)
})

test('an older companion keeps its direct promotion and omits crop from the request', async () => {
  const {sheet, root, fetch} = await open(() => reply(photo))
  await sheet._choose(files.slice(0, 1))
  const promote = () =>
    [...root.querySelectorAll('article md-outlined-button')].find(button =>
      button.textContent.includes('Use as main picture')
    )
  await vi.waitFor(() => expect(promote()).toBeTruthy())
  promote().click()
  await vi.waitFor(() => {
    const request = fetch.mock.calls.find(([url]) => url.endsWith('/7/main'))
    expect(JSON.parse(request[1].body)).toEqual({person: 'P1', link_id: 13})
    expect(request[1].headers['Idempotency-Key']).toBeTruthy()
  })
  expect(
    root.querySelector('grampsjs-photo-crop').renderRoot.querySelector('dialog')
      .open
  ).toBe(false)
})

test('a newly uploaded picture opens the crop editor and cancel sends no write', async () => {
  const supported = {
    ...photo,
    width: 300,
    height: 500,
    people: [{...photo.people[0], crop: null}],
  }
  const {sheet, root, fetch} = await open(() => reply(supported))
  await sheet._choose(files.slice(0, 1))
  const promote = () =>
    [...root.querySelectorAll('article md-outlined-button')].find(button =>
      button.textContent.includes('Use as main picture')
    )
  const opensCrop = async () => {
    promote().click()
    const editor = root.querySelector('grampsjs-photo-crop')
    await vi.waitFor(() =>
      expect(editor.renderRoot.querySelector('dialog').open).toBe(true)
    )
    return editor.renderRoot
  }
  await vi.waitFor(() => expect(promote()).toBeTruthy())
  const cancelled = await opensCrop()
  cancelled.querySelector('#cancel').click()
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/7/main'))).toBe(false)
  const saving = await opensCrop()
  saving.querySelector('#crop-area img').dispatchEvent(new Event('load'))
  await saving.host.updateComplete
  saving.querySelector('#save').click()
  await vi.waitFor(() => {
    const request = fetch.mock.calls.find(([url]) => url.endsWith('/7/main'))
    expect(JSON.parse(request[1].body)).toEqual({
      person: 'P1',
      link_id: 13,
      crop: [0, 20, 100, 80],
      from_crop: null,
    })
  })
})

test.each(['whole', 'cancel'])(
  'the add-photo dialog handles a crop conflict before %s',
  async next => {
    const link = {...photo.people[0], crop: null}
    const supported = {...photo, width: 300, height: 500, people: [link]}
    const currentCrop = [0, 20, 100, 80]
    const latest = crop => ({
      ...supported,
      people: [{...link, crop, main: true, actions: ['edit_crop']}],
    })
    const writes = []
    const {sheet, root, fetch} = await open((url, init) => {
      if (url.endsWith('/photos/7')) return reply(latest(currentCrop))
      if (!url.endsWith('/7/main')) return reply(supported)
      writes.push({
        body: JSON.parse(init.body),
        key: init.headers['Idempotency-Key'],
      })
      if (writes.length === 1)
        return reply({code: 'crop_changed', crop: currentCrop}, 409)
      if (writes.length === 2) return Promise.reject(new Error('offline'))
      return reply(latest(null))
    })
    await sheet._choose(files.slice(0, 1))
    const action = label =>
      [...root.querySelectorAll('article md-outlined-button')].find(button =>
        button.textContent.includes(label)
      )
    await vi.waitFor(() => expect(action('Use as main picture')).toBeTruthy())
    action('Use as main picture').click()
    const editor = root.querySelector('grampsjs-photo-crop').renderRoot
    const dialog = editor.querySelector('dialog')
    const whole = editor.querySelector('#whole')
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    whole.click()
    await vi.waitFor(() =>
      expect(editor.querySelector('[role=alert]')?.textContent).toContain(
        'Save again to use yours.'
      )
    )
    expect(writes[0].body).toEqual({
      person: 'P1',
      link_id: 13,
      crop: null,
      from_crop: null,
    })
    editor.querySelector(`#${next}`).click()
    if (next === 'cancel') {
      await vi.waitFor(() => expect(action('Change crop')).toBeTruthy())
      expect(fetch.mock.calls.some(([url]) => url.endsWith('/photos/7'))).toBe(
        true
      )
      expect(writes).toHaveLength(1)
    } else {
      await vi.waitFor(() =>
        expect(editor.querySelector('[role=alert]')?.textContent).toBe(
          'We could not save this photo.'
        )
      )
      whole.click()
      expect(writes[1].body).toEqual({
        ...writes[0].body,
        from_crop: currentCrop,
      })
      await vi.waitFor(() => expect(writes[2]).toEqual(writes[1]))
      expect(writes[1].key).not.toBe(writes[0].key)
    }
    await vi.waitFor(() => expect(dialog.open).toBe(false))
  }
)

test('a crop reply for a different link does not report a saved portrait', async () => {
  const link = {...photo.people[0], crop: null}
  const supported = {...photo, width: 300, height: 500, people: [link]}
  const {sheet, root} = await open(url =>
    reply(
      url.endsWith('/7/main')
        ? {
            ...supported,
            people: [link, {...link, handle: 'P2', link_id: 14, main: true}],
          }
        : supported
    )
  )
  await sheet._choose(files.slice(0, 1))
  const promote = () =>
    [...root.querySelectorAll('article md-outlined-button')].find(button =>
      button.textContent.includes('Use as main picture')
    )
  await vi.waitFor(() => expect(promote()).toBeTruthy())
  promote().click()
  const editor = root.querySelector('grampsjs-photo-crop')
  const dialog = () => editor.renderRoot.querySelector('dialog')
  await vi.waitFor(() => expect(dialog()?.open).toBe(true))
  editor.renderRoot.querySelector('#whole').click()
  await vi.waitFor(() =>
    expect(editor.renderRoot.querySelector('[role=alert]')).toBeTruthy()
  )
  expect(dialog().open).toBe(true)
  expect(sheet._rows[0].saved).toBe('')
})

test('an earlier closed tag does not hide the crop action for the same person', async () => {
  const closed = {...photo.people[0], crop: null, state: 'closed', actions: []}
  const shown = {...photo.people[0], crop: null, link_id: 14}
  const supported = {...photo, width: 300, height: 500, people: [closed, shown]}
  const {sheet, root} = await open(() => reply(supported))
  await sheet._choose(files.slice(0, 1))
  await vi.waitFor(() =>
    expect(root.querySelector('article form')).toBeTruthy()
  )
  const text = root.querySelector('article').textContent
  expect(text).toContain('Use as main picture')
  expect(text).toContain('On the page now')
})
