import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {apiGet, apiPutPostDelete, retryRateLimited} from '../../src/api.js'
import {companionRequest} from '../../src/companionApi.js'
import {isGuestIdentity} from '../../src/companionJoin.js'
import {recordingsConfig, recordingsRequest} from '../../src/recordings/api.js'
import {isRecordingBusy, setRecordingBusy} from '../../src/recordings/busy.js'
import {Uploader} from '../../src/recordings/uploader.js'
import {CompanionPersonItems} from '../../src/companionPersonItems.js'
import {GrampsjsViewRecord} from '../../src/views/GrampsjsViewRecord.js'
import {GrampsjsViewSearch} from '../../src/views/GrampsjsViewSearch.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/components/GrampsjsPausedAccounts.js'
import {appState, mount, reply} from './companionFixtures.js'

const paused = {
  error: 'member_paused',
  message: 'A family admin will look soon.',
}
const account = {
  user_id: 'a',
  name: 'P-101',
  state: 'paused',
  version: 1,
  since: 1798243000,
  amount: 210,
  window: 'day',
  kind: 'records',
}
const decision = {by: 'b', at: 1798243260, state: 'closed', pending: false}
const closed = {...account, version: 2, amount: null, state: 'closed', decision}
const recording = {}
let auth
let state
let notice
let fetch

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  auth = {...appState.auth, claims: {sub: 'relative', tree: 'fixture'}}
  state = {
    ...appState,
    auth,
    signout: vi.fn(),
    apiGet: vi.fn(async () => ({data: {state: 'open'}})),
  }
  notice = vi.fn()
  window.addEventListener('reading:blocked', notice)
  fetch = vi.fn(() => reply(paused, 403))
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  window.removeEventListener('reading:blocked', notice)
  setRecordingBusy(recording, false)
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const limit = () =>
  new Response(
    JSON.stringify({error: {type: 'member_break', message: 'Wait'}}),
    {
      status: 429,
      headers: {'Retry-After': '60'},
    }
  )

it('stops before the generic waiting loop', async () => {
  const send = vi.fn(limit)
  const waiting = vi.fn()
  const result = retryRateLimited(send, {onRetry: waiting})
  await vi.advanceTimersByTimeAsync(60001)
  expect(waiting).not.toHaveBeenCalled()
  expect((await result).status).toBe(429)
  expect(send).toHaveBeenCalledTimes(1)
})

it('announces one break, keeps the error and does not cache an empty list', async () => {
  fetch.mockImplementation(limit)
  const result = await apiGet(auth, '/api/people/')
  expect(result.errorDetail.status).toBe(429)
  expect(result.data).toBeUndefined()
  await apiGet(auth, '/api/people/')
  expect(notice).toHaveBeenCalledTimes(1)
  expect(notice.mock.calls[0][0].detail.block.until).toBe(Date.now() + 60000)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(['api', 'companion', 'recordings'])(
  'handles a pause from %s once',
  async service => {
    if (service === 'api') {
      fetch.mockImplementation(() =>
        reply({error: {type: paused.error, message: paused.message}}, 403)
      )
      expect(
        (await apiPutPostDelete(auth, 'PUT', '/api/notes/a', {})).error
      ).toBe(paused.message)
    } else {
      const call =
        service === 'companion' ? companionRequest : recordingsRequest
      await expect(call(auth, '/stories')).rejects.toMatchObject({
        code: paused.error,
      })
    }
    await apiGet(auth, '/api/people/')
    expect(notice).toHaveBeenCalledTimes(1)
    expect(notice.mock.calls[0][0].detail.block.message).toBe(paused.message)
    expect(fetch).toHaveBeenCalledTimes(1)
  }
)

it('keeps a paused relative confirmed', async () => {
  const identity = {
    paused: true,
    reading: 'paused',
    confirmed: true,
    person_confirmed: true,
  }
  fetch
    .mockImplementationOnce(() => reply(paused, 403))
    .mockImplementationOnce(() => reply(identity))
  const app = {
    appState: state,
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _updateAppState(change) {
      this.appState = {...this.appState, ...change}
    },
    _handleNav: vi.fn(),
  }
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(app.appState.identity).toMatchObject({...identity, required: false})
  expect(isGuestIdentity(app.appState)).toBe(false)
  expect(app._handleNav).not.toHaveBeenCalled()
})

it.each([companionRequest, recordingsRequest])(
  'takes a deadline from the API when the service omits it',
  async request => {
    fetch
      .mockImplementationOnce(() =>
        reply({error: 'member_break', message: 'Wait'}, 429)
      )
      .mockImplementationOnce(() =>
        reply({state: 'break', until: Date.now() / 1000 + 60})
      )
    await expect(request(auth, '/stories')).rejects.toMatchObject({
      code: 'member_break',
    })
    state.apiGet = path => apiGet(auth, path)
    const view = mount('grampsjs-reading-pause', {
      appState: state,
      block: auth.readingBlock,
    })
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch.mock.calls[1][0]).toContain('/api/users/-/reading/')
    expect(
      view.renderRoot.querySelector('button').getAttribute('aria-disabled')
    ).toBe('true')
    expect(auth.readingBlock.until).toBe(Date.now() + 59999)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenCalledTimes(2)
  }
)

it('holds a pause after a failed check and permits a second manual check', async () => {
  state.apiGet.mockResolvedValueOnce({data: {state: 'closed'}})
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: paused.error, message: paused.message},
  })
  const resume = vi.fn()
  view.addEventListener('reading:resume', resume)
  await view.updateComplete
  const button = view.renderRoot.querySelector('button')
  button.click()
  await vi.advanceTimersByTimeAsync(120000)
  expect(resume).not.toHaveBeenCalled()
  expect(state.apiGet).toHaveBeenCalledTimes(1)
  button.click()
  await vi.advanceTimersByTimeAsync(1)
  expect(resume).toHaveBeenCalledOnce()
})

it('keeps a last break informational and lets an admin change a decision', async () => {
  const view = mount('grampsjs-paused-accounts', {
    appState: state,
    accounts: [closed, {user_id: 'c', name: 'P-103', last_break: 1798243000}],
    admins: {b: 'P-102'},
  })
  await view.updateComplete
  const root = view.renderRoot
  expect(root.querySelectorAll('button')).toHaveLength(3)
  expect(root.querySelector('li').textContent).toContain('P-103')
  const updated = {
    ...closed,
    version: 3,
    state: 'free',
    decision: {...decision, state: 'free', until: 1798848060},
  }
  fetch.mockImplementationOnce(() => reply({account: updated}))
  root.querySelectorAll('button')[1].click()
  await vi.advanceTimersByTimeAsync(1)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    user_id: 'a',
    version: 2,
    state: 'free',
  })
  expect(root.textContent).toContain('The usual limits return on')
  fetch.mockImplementationOnce(() =>
    reply({
      account: {
        ...updated,
        state: 'open',
        decision: {...decision, state: 'open'},
      },
    })
  )
  root.querySelectorAll('button')[0].click()
  await vi.advanceTimersByTimeAsync(1)
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    user_id: 'a',
    version: 3,
    state: 'open',
  })
  expect(root.textContent).not.toContain('The usual limits return on')
})

it('shows a local clock and checks once at the deadline', async () => {
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: 'member_break', until: Date.now() + 60000},
  })
  const resume = vi.fn()
  view.addEventListener('reading:resume', resume)
  await view.updateComplete
  expect(view.renderRoot.textContent).toMatch(/12:01/)
  const button = view.renderRoot.querySelector('button')
  expect(button.getAttribute('aria-disabled')).toBe('true')
  button.click()
  await vi.advanceTimersByTimeAsync(59999)
  expect(state.apiGet).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(button.getAttribute('aria-disabled')).toBe('false')
  expect(resume).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(600000)
  expect(state.apiGet).toHaveBeenCalledTimes(1)
})

it('shows the translated pause and checks only on request', async () => {
  state.i18n = {
    strings: {
      'Your account is paused because it read far more than usual. A family admin will look at it soon. Nothing is lost. If you need the site sooner, please contact a family admin.':
        'Translated notice',
    },
  }
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: paused.error, message: paused.message},
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain('Translated notice')
  expect(view.renderRoot.querySelector('a[href="/help"]')).toBeTruthy()
  expect(view.renderRoot.querySelector('a[href="/privacy"]')).toBeTruthy()
  await vi.advanceTimersByTimeAsync(600000)
  expect(state.apiGet).not.toHaveBeenCalled()
  view.renderRoot.querySelector('button').click()
  await vi.advanceTimersByTimeAsync(1)
  expect(state.apiGet).toHaveBeenCalledTimes(1)
  expect(state.signout).not.toHaveBeenCalled()
})

it.each(['recording', 'uploading', 'offline'])(
  'keeps the recorder and sends the saved take during %s',
  async phase => {
    setRecordingBusy(recording, true)
    const row = {
      key: 'take',
      remoteId: 'story',
      finished: true,
      patch: {storyteller: {name: 'P-101'}},
    }
    const outbox = Object.assign(new EventTarget(), {
      story: async () => row,
      takes: async () => [{endSent: true}],
      updateStory: async (key, change) => Object.assign(row, change(row)),
    })
    const send = vi.fn(async () => ({id: 'story', state: 'saved'}))
    let finish
    if (phase === 'uploading')
      send.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve
          })
      )
    const uploader = new Uploader(auth, {outbox, request: send})
    const saved = vi.fn()
    uploader.addEventListener('saved', saved)
    const sending = phase === 'uploading' && uploader._sendStory(row.key)
    await vi.advanceTimersByTimeAsync(1)
    await apiGet(auth, '/api/people/')
    const view = mount('grampsjs-reading-pause', {
      appState: state,
      block: auth.readingBlock,
    })
    await view.updateComplete
    expect(view.renderRoot.querySelector('dialog')).toBeNull()
    if (finish) {
      finish({id: 'story', state: 'saved'})
      await sending
    } else await uploader._sendStory(row.key)
    await vi.advanceTimersByTimeAsync(1)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(row.synced).toBe(true)
    expect(row.patch).toBeTruthy()
    expect(send).toHaveBeenCalledTimes(1)
    setRecordingBusy(recording, false)
    await view.updateComplete
    expect(view.renderRoot.querySelector('dialog')).toBeTruthy()
  }
)

it.each([200, 202, 409])(
  'shows the latest decision and preserves focus after %s',
  async status => {
    const result =
      status === 202
        ? {
            ...account,
            version: 2,
            amount: null,
            decision: {...decision, pending: true},
          }
        : closed
    fetch.mockImplementation(() =>
      reply(
        {account: result, ...(status === 409 && {error: 'conflict'})},
        status
      )
    )
    const view = mount('grampsjs-paused-accounts', {
      appState: state,
      accounts: [account],
      admins: {b: 'P-102'},
    })
    await view.updateComplete
    const root = view.renderRoot
    expect(root.textContent).toContain('About 210 records in a day')
    expect(root.textContent).toContain('Nobody knows which pages were read.')
    const button = root.querySelectorAll('button')[2]
    button.focus()
    button.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      user_id: 'a',
      version: 1,
      state: 'closed',
    })
    expect(root.activeElement).toBe(button)
    expect(root.textContent).toContain('P-102')
    expect(root.textContent).not.toContain('210')
    if (status === 202) expect(root.textContent).toContain("We'll keep trying")
    if (status === 409)
      expect(root.textContent).toContain('Somebody else decided first')
  }
)

it('copies all new reading modules into the family image', () => {
  const recipe = readFileSync('api-overlay.txt', 'utf8')
  for (const name of [
    'member_limits',
    'reading_state',
    'resources/member_reading',
    'resources/object_query',
    'resources/sort',
    'resources/timeline',
  ]) {
    expect(recipe).toContain('api/' + name + '.py')
  }
})

it('holds a dirty suggestion across a blocked refresh', async () => {
  const items = new CompanionPersonItems({
    addController: vi.fn(),
    requestUpdate: vi.fn(),
  })
  items._auth = auth
  items._handle = 'person'
  items.items = [{id: 'note'}]
  items.updateDraft({id: 'note', dirty: true})
  await items._load()
  expect(items.items).toEqual([{id: 'note'}])
  expect(items._drafts.has('note')).toBe(true)
})

it('keeps search results and resumes the interrupted query once', async () => {
  const search = new GrampsjsViewSearch()
  search.active = true
  search.appState = {...state, apiGet: path => apiGet(auth, path)}
  search._query = 'fixture'
  search._data = [{object_type: 'person'}]
  search._totalCount = 1
  fetch.mockImplementationOnce(limit).mockImplementation(() => reply([]))
  await search._fetchData('query=fixture')
  expect(search._data).toHaveLength(1)
  expect(search.error).toBe(false)
  auth.readingBlock = null
  search._resumeReading({detail: {auth}})
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('sends an offline story through the real recordings request during a pause', async () => {
  auth.getValidAccessToken = async () =>
    'fixture.' + btoa(JSON.stringify(auth.claims)) + '.fixture'
  const row = {key: 'offline', finished: true, mode: 'story'}
  const take = {n: 0, ended: true, durationMs: 3000, parts: 1, kind: 'audio'}
  let part = {seq: 0, bytes: 4, data: 'test'}
  const outbox = Object.assign(new EventTarget(), {
    stories: async () => [row],
    story: async () => row,
    takes: async () => [take],
    updateStory: async (key, change) => Object.assign(row, change(row)),
    updateTake: async (key, n, patch) => Object.assign(take, patch),
    nextPart: async () => part,
    markSent: async () => {
      part = null
    },
  })
  await apiGet(auth, '/api/people/')
  const put = vi.fn()
  const uploader = new Uploader(auth, {outbox, put})
  const send = vi.fn(async (url, {method}) => {
    expect(method).toBe('POST')
    if (url.endsWith('/stories')) return reply({id: 'story'})
    if (url.endsWith('/takes')) return reply({take: 'take'})
    if (url.endsWith('/parts')) return reply({url: 'part', headers: {}})
    if (url.endsWith('/finish')) return reply({id: 'story', state: 'saved'})
    return reply({ok: true})
  })
  vi.stubGlobal('fetch', send)
  await uploader._sendStory(row.key)
  expect(put).toHaveBeenCalledOnce()
  expect(take.endSent).toBe(true)
  expect(row.synced).toBe(true)
  expect(send).toHaveBeenCalledTimes(6)
})

it.each(['api', 'companion', 'recordings', 'local'])(
  'ignores a late %s refusal after resume',
  async service => {
    const block = {code: paused.error, message: paused.message}
    auth.readingBlock = block
    const resume = () =>
      GrampsJs.prototype._resumeReading.call(
        {appState: state, requestUpdate: vi.fn(), _loadDbInfo: vi.fn()},
        {detail: {block}}
      )
    let release
    const body = new Promise(resolve => {
      release = resolve
    })
    if (service !== 'local') {
      auth.readingBlock = null
      fetch.mockResolvedValue({
        status: 429,
        headers: new Headers({'Retry-After': '60'}),
        json: () => body,
      })
    }
    const request =
      service === 'companion'
        ? companionRequest
        : service === 'recordings'
        ? recordingsRequest
        : apiGet
    const pending = request(auth, '/stories').catch(() => {})
    if (service !== 'local') {
      await vi.advanceTimersByTimeAsync(1)
      auth.readingBlock = block
    }
    resume()
    release({error: 'member_break'})
    await pending
    expect(auth.readingBlock).toBeNull()
    expect(notice).not.toHaveBeenCalled()
  }
)

it('resumes the hidden-photo check after a reading break', async () => {
  const block = {code: 'member_break'}
  auth.readingBlock = block
  auth.session = {}
  const root = Object.create(GrampsJs.prototype)
  root.appState = {...state, photoStatus: 'pending'}
  root._photoSession = auth.session
  root.requestUpdate = vi.fn()
  root._loadDbInfo = vi.fn()
  fetch.mockImplementation(() => reply({handles: ['M1'], checksums: []}))
  await root._refreshHiddenPhotos()
  expect(root.appState.photoStatus).toBe('pending')
  expect(fetch).not.toHaveBeenCalled()
  root._resumeReading({detail: {block}})
  await root._photoRequest.promise
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/photos/hidden',
  ])
  expect(root.appState.photoStatus).toBe('ready')
  expect(root.appState.hiddenPhotos.handles).toEqual(['M1'])
})

it.each(['config', 'story'])('rejects stale decoded %s data', async kind => {
  auth.session = {}
  auth.assertSession = session => {
    if (session !== auth.session) throw new Error('expired')
  }
  let release
  fetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: () =>
      new Promise(resolve => {
        release = resolve
      }),
  })
  const pending =
    kind === 'config'
      ? recordingsConfig(auth, {again: true})
      : recordingsRequest(auth, '/stories').catch(() => null)
  await vi.advanceTimersByTimeAsync(1)
  auth.session = {}
  release({enabled: true})
  expect(await pending).toBeNull()
})

it('checks again at the revised deadline and bounds retries', async () => {
  state.apiGet.mockImplementation(async () => ({
    data: {state: 'break', until: Date.now() / 1000 + 5},
  }))
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: 'member_break', until: Date.now() + 1000},
  })
  await vi.advanceTimersByTimeAsync(1001)
  expect(
    view.renderRoot.querySelector('button').getAttribute('aria-disabled')
  ).toBe('true')
  await vi.advanceTimersByTimeAsync(60000)
  expect(state.apiGet).toHaveBeenCalledTimes(2)
  expect(
    view.renderRoot.querySelector('button').getAttribute('aria-disabled')
  ).toBe('false')
})

it('allows manual retry with an older status reply', async () => {
  state.apiGet.mockResolvedValue({data: {state: 'break'}})
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: 'member_break'},
  })
  await vi.advanceTimersByTimeAsync(1000)
  expect(
    view.renderRoot.querySelector('button').getAttribute('aria-disabled')
  ).toBe('false')
})

it('keeps focus during a check and closes before removal', async () => {
  const input = document.body.appendChild(document.createElement('input'))
  input.focus()
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: paused.error},
  })
  await view.updateComplete
  const dialog = view.renderRoot.querySelector('dialog')
  const button = dialog.querySelector('button')
  button.focus()
  let release
  state.apiGet.mockImplementation(
    () =>
      new Promise(resolve => {
        release = resolve
      })
  )
  button.click()
  await view.updateComplete
  expect(button.disabled).toBe(false)
  expect(button.getAttribute('aria-disabled')).toBe('true')
  release({data: {state: 'open'}})
  await vi.advanceTimersByTimeAsync(1)
  expect(dialog.open).toBe(false)
  expect(document.activeElement).toBe(input)
})

it('covers a finished form while keeping the reload guard', async () => {
  const page = {isConnected: true, active: true, _finishing: {key: 'take'}}
  GrampsjsViewRecord.prototype._hold.call(page)
  try {
    const view = mount('grampsjs-reading-pause', {
      appState: state,
      block: {code: paused.error},
    })
    await view.updateComplete
    expect(isRecordingBusy()).toBe(true)
    expect(view.renderRoot.querySelector('dialog')).toBeTruthy()
  } finally {
    setRecordingBusy(page, false)
  }
})

it('permits only exclusions during a pause', async () => {
  auth.readingBlock = {code: paused.error}
  fetch.mockImplementation(() => reply({takes: []}))
  const patch = body =>
    recordingsRequest(auth, '/stories/s1', {method: 'PATCH', body})
  await patch({left_out: {0: true}})
  for (const body of [
    {left_out: {0: false}},
    {left_out: {0: true}, subjects: []},
    {left_out: {}},
  ])
    await expect(patch(body)).rejects.toMatchObject({code: paused.error})
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('checks status once for failed images and retries only failures', async () => {
  state.apiGet = vi.fn(async () => ({data: {state: 'paused'}}))
  const images = ['a', 'b', 'c'].map(handle =>
    mount('grampsjs-img', {
      handle,
      size: 100,
      mime: 'image/jpeg',
      appState: state,
    })
  )
  await Promise.all(images.map(img => img.updateComplete))
  for (const img of images.slice(0, 2))
    img.renderRoot.querySelector('img').dispatchEvent(new Event('error'))
  await vi.advanceTimersByTimeAsync(1)
  expect(state.apiGet).toHaveBeenCalledTimes(1)
  expect(auth.readingBlock?.code).toBe('member_paused')
  auth.readingBlock = null
  window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
  expect(images.map(img => img._imgGeneration)).toEqual([1, 1, 0])
})

it('bounds renewed Retry-After deadlines and ignores the metadata detour', async () => {
  fetch.mockImplementation(limit)
  state.apiGet = path => apiGet(auth, path)
  await apiGet(auth, '/api/people/')
  await apiGet(auth, '/api/metadata/?surnames=true')
  expect(fetch).toHaveBeenCalledTimes(1)
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: auth.readingBlock,
  })
  const listener = event => {
    view.block = event.detail.block
  }
  window.addEventListener('reading:blocked', listener)
  await vi.advanceTimersByTimeAsync(180001)
  window.removeEventListener('reading:blocked', listener)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(
    view.renderRoot.querySelector('button').getAttribute('aria-disabled')
  ).toBe('false')
})

it('checks for another account after an image failure and ignores a late status', async () => {
  let release
  state.apiGet.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve
      })
  )
  const img = mount('grampsjs-img', {
    handle: 'a',
    size: 100,
    mime: 'image/jpeg',
    appState: state,
  })
  await img.updateComplete
  img.renderRoot.querySelector('img').dispatchEvent(new Event('error'))
  auth.claims = {sub: 'another'}
  release({data: {state: 'paused'}})
  await vi.advanceTimersByTimeAsync(1)
  expect(auth.readingBlock).toBeFalsy()
  img.handle = 'new'
  await img.updateComplete
  img.renderRoot.querySelector('img').dispatchEvent(new Event('error'))
  expect(state.apiGet).toHaveBeenCalledTimes(2)
})

it('ignores a late paused response on account change', async () => {
  let release
  fetch.mockResolvedValue({
    status: 403,
    headers: new Headers(),
    json: () =>
      new Promise(resolve => {
        release = resolve
      }),
  })
  const pending = apiGet(auth, '/api/people/')
  await vi.advanceTimersByTimeAsync(1)
  auth.readingGeneration = 1
  auth.claims = {sub: 'another'}
  release(paused)
  await pending
  expect(notice).not.toHaveBeenCalled()
})
