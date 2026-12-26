import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {apiGet, apiPutPostDelete, retryRateLimited} from '../../src/api.js'
import {companionRequest} from '../../src/companionApi.js'
import {isGuestIdentity} from '../../src/companionJoin.js'
import {recordingsRequest} from '../../src/recordings/api.js'
import {setRecordingBusy} from '../../src/recordings/busy.js'
import {Uploader} from '../../src/recordings/uploader.js'
import {CompanionPersonItems} from '../../src/companionPersonItems.js'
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
      .mockImplementationOnce(limit)
    await expect(request(auth, '/stories')).rejects.toMatchObject({
      code: 'member_break',
    })
    state.apiGet = path => apiGet(auth, path)
    const view = mount('grampsjs-reading-pause', {
      appState: state,
      block: auth.readingBlock,
    })
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch.mock.calls[1][0]).toContain('/api/metadata/?surnames=true')
    expect(view.renderRoot.querySelector('button').disabled).toBe(true)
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
  expect(button.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(59999)
  expect(state.apiGet).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(button.disabled).toBe(false)
  expect(resume).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(600000)
  expect(state.apiGet).toHaveBeenCalledTimes(1)
})

it('keeps the draft mounted, shows the API text and checks only on request', async () => {
  const draft = document.createElement('textarea')
  draft.value = 'Unsent note'
  document.body.append(draft)
  const view = mount('grampsjs-reading-pause', {
    appState: state,
    block: {code: paused.error, message: paused.message},
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain(paused.message)
  expect(view.renderRoot.querySelector('a[href="/help"]')).toBeTruthy()
  expect(view.renderRoot.querySelector('a[href="/privacy"]')).toBeTruthy()
  await vi.advanceTimersByTimeAsync(600000)
  expect(state.apiGet).not.toHaveBeenCalled()
  view.renderRoot.querySelector('button').click()
  await vi.advanceTimersByTimeAsync(1)
  expect(state.apiGet).toHaveBeenCalledTimes(1)
  expect(draft.value).toBe('Unsent note')
  expect(state.signout).not.toHaveBeenCalled()
})

it.each(['recording', 'uploading', 'offline'])(
  'keeps the recorder and sends the saved take during %s',
  async phase => {
    setRecordingBusy(recording, true)
    const row = {
      key: 'take',
      remoteId: 'story',
      finished: phase !== 'recording',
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
    row.finished = true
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
    expect(root.textContent).toContain('about 210 records in a day')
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
  const recipe = readFileSync('Dockerfile.family', 'utf8')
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
