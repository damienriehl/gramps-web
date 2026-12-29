import {afterEach, describe, expect, it, vi} from 'vitest'
import {getInitialAppState, saveUnknown} from '../../src/appState.js'
import {dispatchErrorMessage} from '../../src/taskResponse.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/views/GrampsjsViewNewCitation.js'
import '../../src/views/GrampsjsViewNewNote.js'
import '../../src/views/GrampsjsViewNewPerson.js'
import '../../src/views/GrampsjsViewNewPlace.js'
import '../../src/views/GrampsjsViewNewRepository.js'
import '../../src/views/GrampsjsViewNewSource.js'

const refused = 'Your change was not saved.'
const alreadySaved = 'This was already saved. Please check it.'
const request = (status, body) => Response.json(body, {status})
const reject = () => {
  throw new TypeError('Connection dropped')
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('tree write failure messages', () => {
  it.each([
    ['apiPost', '/api/objects/', 400, {error: {message: 'Invalid field.'}}],
    ['apiPut', '/api/people/fixture?less_exact=1', 403, {message: 'Private.'}],
    ['apiDelete', '/api/notes/fixture', 413, {}],
    ['apiPost', '/api/sources/', 429, {message: 'Write rate exceeded.'}],
  ])('reports a refusal from %s', async (method, url, status, body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(request(status, body)))
    const app = getInitialAppState()
    const reason = body?.error?.message ?? body.message
    const res = await app[method](url, {})
    expect(res.error).toBe(reason ? `${refused} ${reason}` : refused)
    expect(res.errorDetail.response).toEqual(body)
    expect(dispatchErrorMessage(app, res)).toBe(res.error)
  })

  it.each([
    ['no answer', reject],
    ['server failure', () => request(504, {message: 'Fixture timeout'})],
    ['cut off body', () => ({status: 201, ok: true, json: reject})],
  ])('reports an unknown outcome for %s', async (_, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer))
    const app = getInitialAppState()
    const res = await app.apiPost('/api/sources/', {_class: 'Source'})
    expect(res.error).toBe(saveUnknown)
    expect(dispatchErrorMessage(app, res)).toBe(saveUnknown)
  })

  it.each([
    ['/api/sources/', 401, {message: 'Sign in.'}, 'Sign in.'],
    [
      '/api/sources/',
      429,
      {error: {type: 'member_break', message: 'Please wait.'}},
      'Please wait.',
    ],
    [
      '/api/sources/',
      403,
      {error: {type: 'member_paused', message: 'Reading paused.'}},
      'Reading paused.',
    ],
    [
      '/api/events/fixture',
      409,
      {error: {reason: 'less_exact', message: 'Less precise.'}},
      'Less precise.',
    ],
    [
      '/api/media/archive/',
      503,
      {message: 'Archive unavailable.'},
      'Archive unavailable.',
    ],
    [
      '/api/trees/-/repair',
      400,
      {message: 'Repair refused.'},
      'Repair refused.',
    ],
  ])(
    'preserves the existing answer for %s (%i)',
    async (path, status, body, message) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(request(status, body)))
      const app = getInitialAppState()
      const save = path === '/api/events/fixture' ? app.apiPut : app.apiPost
      expect(await save(path, {})).toMatchObject({error: message})
    }
  )

  it('preserves task lock refresh while keeping the save wording', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(request(409, {error: {type: 'task_locked'}}))
    )
    const app = getInitialAppState()
    app.loadActiveTasks = vi.fn()
    const res = await app.apiPost('/api/objects/delete-by-handle/', [])
    expect(dispatchErrorMessage(app, res)).toBe(refused)
    expect(app.loadActiveTasks).toHaveBeenCalledOnce()
  })

  it('leaves successful saves and the database change event alone', async () => {
    const data = [{new: {handle: 'fixture', gramps_id: 'S0001'}}]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(request(201, data)))
    const notify = vi.fn()
    window.addEventListener('db:changed', notify, {once: true})
    expect(
      await getInitialAppState().apiPost('/api/sources/', {})
    ).toMatchObject({data})
    expect(notify).toHaveBeenCalledOnce()
  })
})

function createHarness(type = 'source') {
  const host = document.createElement('section')
  const shadow = host.attachShadow({mode: 'open'})
  const snackbar = document.createElement('grampsjs-snackbar')
  snackbar.id = 'app-snackbar'
  const form = document.createElement(`grampsjs-view-new-${type}`)
  const appState = getInitialAppState()
  const root = {
    appState,
    shadowRoot: shadow,
    _: key => key,
    _showMessage: GrampsJs.prototype._showMessage,
    _loadPage: vi.fn(),
    _disableEditMode: vi.fn(),
  }
  const seen = {errors: [], notifications: [], paths: []}
  host.addEventListener('grampsjs:error', e => {
    seen.errors.push(e.detail.message)
    GrampsJs.prototype._handleError.call(root, e)
  })
  host.addEventListener('grampsjs:notification', e => {
    seen.notifications.push(e.detail.message)
    GrampsJs.prototype._handleNotification.call(root, e)
  })
  host.addEventListener('nav', e => {
    seen.paths.push(e.detail.path)
    GrampsJs.prototype._handleNav.call(root, e)
  })
  form.appState = appState
  snackbar.appState = appState
  form.renderContent = () => form.renderButtons()
  form.active = true
  form.isFormValid = true
  const submit = vi.spyOn(form, '_submit')
  shadow.append(form, snackbar)
  document.body.append(host)
  const add = async () => {
    await form.updateComplete
    form.shadowRoot.querySelector('md-filled-button').click()
    await submit.mock.results.at(-1).value
    await form.updateComplete
  }
  return {form, add, seen, snackbar, appState, root}
}

function createServer(...answers) {
  const requests = []
  const fetch = vi.fn((url, options) => {
    const {method, body, cache} = options
    const record = body === undefined ? undefined : JSON.parse(body)
    requests.push({url: new URL(url).pathname, method, record, cache})
    const respond = answers.shift()
    if (!respond) throw new Error(`Unexpected request: ${method} ${url}`)
    return respond(record)
  })
  vi.stubGlobal('fetch', fetch)
  return requests
}

const fixture = {title: 'Fixture label', private: true, _class: 'Source'}
const duplicate = () => request(409, {message: 'Handle already exists.'})

describe('create retries', () => {
  it.each(['source', 'person', 'place', 'repository', 'citation', 'note'])(
    'gives the %s form a handle on its first Add and reuses it on retry',
    async type => {
      const requests = createServer(
        reject,
        () => request(403, {}),
        () => request(404, {})
      )
      const {add, seen, form} = createHarness(type)
      await add()
      form.active = false
      await form.updateComplete
      form.active = true
      await add()
      const [first, second, lookup] = requests
      const handle = body => (Array.isArray(body) ? body[0] : body).handle
      expect(handle(first.record)).toEqual(expect.any(String))
      expect(handle(second.record)).toBe(handle(first.record))
      expect(lookup).toMatchObject({method: 'GET', cache: 'no-store'})
      expect(seen.errors).toEqual([saveUnknown, saveUnknown])
    }
  )

  it('does not double-submit while Add is pending', async () => {
    const {add} = createHarness()
    let reply
    const requests = createServer(
      () =>
        new Promise(resolve => {
          reply = resolve
        })
    )
    const first = add()
    await vi.waitFor(() => expect(reply).toEqual(expect.any(Function)))
    await add()
    expect(requests).toHaveLength(1)
    reply(request(400, {}))
    await first
  })

  it.each([
    {
      outcome: 'success',
      reply: record => request(201, [{new: {...record, gramps_id: 'S0001'}}]),
      path: 'source/S0001',
    },
    {
      outcome: 'refusal',
      reply: () => request(400, {message: 'Invalid field.'}),
      message: `${refused} Invalid field.`,
    },
    {
      outcome: 'unknown',
      reply: () => request(504, {}),
      message: saveUnknown,
    },
  ])(
    'reports a pending $outcome after Reset and uses a new handle on the next Add',
    async ({reply, path, message}) => {
      const response = Promise.withResolvers()
      const requests = createServer(
        () => response.promise,
        record => request(201, [{new: {...record, gramps_id: 'S0002'}}])
      )
      const {add, form, seen, snackbar} = createHarness()
      form.data = {...fixture}
      const first = add()
      await vi.waitFor(() => expect(requests).toHaveLength(1))
      form.shadowRoot.querySelector('md-outlined-button').click()
      expect(form.isFormValid).toBe(false)
      response.resolve(reply(requests[0].record))
      await first

      expect(seen.paths).toEqual(path ? [path] : [])
      expect(seen.errors).toEqual(message ? [message] : [])
      if (message) expect(snackbar._current.message).toContain(message)

      form.data = {...fixture}
      form.isFormValid = true
      await add()
      expect(requests.map(r => r.method)).toEqual(['POST', 'POST'])
      expect(requests[1].record.handle).toEqual(expect.any(String))
      expect(requests[1].record.handle).not.toBe(requests[0].record.handle)
      expect(seen.paths.at(-1)).toBe('source/S0002')
    }
  )

  it('suppresses the pending create result after Reset and a session change', async () => {
    const response = Promise.withResolvers()
    const {add, appState, form, seen} = createHarness()
    const post = vi.fn(() => response.promise)
    appState.apiPost = post
    const first = add()
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
    form.shadowRoot.querySelector('md-outlined-button').click()
    appState.auth.unpinTree()
    const [, {handle}] = post.mock.calls[0]
    response.resolve({data: [{new: {handle, gramps_id: 'S0001'}}]})
    await first
    expect(seen).toEqual({paths: [], errors: [], notifications: []})
  })

  it.each([400, 409])(
    'looks up an already stored handle on the first refusal (%i)',
    async status => {
      let saved
      const requests = createServer(
        record => {
          saved = {handle: record.handle, gramps_id: 'S0001'}
          return status === 400
            ? request(400, {error: {message: 'Error while adding object'}})
            : duplicate()
        },
        () => request(200, saved)
      )
      const {form, add, seen} = createHarness()
      form.data = {...fixture}
      await add()
      expect(requests[1]).toMatchObject({
        method: 'GET',
        url: `/api/sources/${saved.handle}`,
        cache: 'no-store',
      })
      expect(seen).toEqual({
        errors: [],
        notifications: [alreadySaved],
        paths: ['source/S0001'],
      })
      expect(form.data.title).toBeUndefined()
    }
  )

  it.each([403, 404, 410])(
    'keeps the first duplicate refusal if the only lookup returns %i',
    async status => {
      createServer(duplicate, () => request(status, {}))
      const {add, seen, snackbar} = createHarness()
      await add()
      expect(seen.errors).toEqual([`${refused} Handle already exists.`])
      expect(snackbar._current.timeout).toBe(5000)
    }
  )

  it('keeps the outcome unknown when a private stored source returns 403 then 404', async () => {
    let stored
    const requests = createServer(
      record => {
        stored = record
        return reject()
      },
      () => request(403, {message: 'Refused.'}),
      () => request(404, {})
    )
    const {form, add, seen, snackbar} = createHarness()
    form.data = {...fixture}
    await add()
    await add()
    expect(stored).toMatchObject({
      private: true,
      handle: requests[1].record.handle,
    })
    expect(seen.errors).toEqual([saveUnknown, saveUnknown])
    expect(seen.paths).toEqual([])
    expect(snackbar._current).toMatchObject({message: saveUnknown, timeout: 0})
  })

  it('opens a record saved on a changed second attempt after both answers were lost', async () => {
    let stored
    const requests = createServer(
      reject,
      record => {
        stored = {
          handle: record.handle,
          gramps_id: 'S0001',
          title: record.title,
        }
        return reject()
      },
      () => request(404, {}),
      duplicate,
      () => request(200, stored)
    )
    const {form, add, seen, snackbar} = createHarness()
    form.data = {...fixture}
    await add()
    form.data = {...fixture, title: 'Different fixture label'}
    await add()
    await add()
    expect(requests.map(r => r.method)).toEqual([
      'POST',
      'POST',
      'GET',
      'POST',
      'GET',
    ])
    expect(stored.title).toBe('Different fixture label')
    expect(seen.paths).toEqual(['source/S0001'])
    expect(seen.errors).toEqual([saveUnknown, saveUnknown])
    expect(seen.notifications).toEqual([alreadySaved])
    expect(snackbar._current.message).toBe(alreadySaved)
    snackbar.dismiss()
    expect(snackbar._current).toBeNull()
    expect(form.data.title).toBe(stored.title)
  })

  it('preserves replaced text after recovery and uses a new handle on the next Add', async () => {
    let stored
    const requests = createServer(
      record => {
        stored = {
          handle: record.handle,
          gramps_id: 'S0001',
          title: record.title,
        }
        return reject()
      },
      duplicate,
      () => request(200, stored),
      record => request(201, [{new: {...record, gramps_id: 'S0002'}}])
    )
    const {form, add, seen} = createHarness()
    form.data = {...fixture}
    await add()
    form.data = {...fixture, title: 'Replacement text'}
    await add()
    expect(form.data.title).toBe('Replacement text')
    expect(seen.paths).toEqual(['source/S0001'])
    await add()
    expect(requests[3].record).toMatchObject({title: 'Replacement text'})
    expect(requests[3].record.handle).not.toBe(stored.handle)
    expect(seen.paths).toEqual(['source/S0001', 'source/S0002'])
  })

  it('clears a persistent message when the same handle receives a successful answer', async () => {
    const requests = createServer(reject, record =>
      request(201, [{new: {...record, gramps_id: 'S0001'}}])
    )
    const {add, seen, snackbar} = createHarness()
    await add()
    expect(snackbar._current.timeout).toBe(0)
    await add()
    expect(requests.map(r => r.method)).toEqual(['POST', 'POST'])
    expect(requests[1].record.handle).toBe(requests[0].record.handle)
    expect(seen.paths).toEqual(['source/S0001'])
    expect(seen.notifications).toEqual([])
    expect(snackbar._current).toBeNull()
  })

  it('clears pending create messages on the sign-out event and retains the update notice', async () => {
    createServer(reject)
    const {add, root, snackbar} = createHarness()
    root._historyPoller = {stop: vi.fn()}
    root._updateAppState = vi.fn()
    window.addEventListener(
      'user:loggedout',
      GrampsJs.prototype._handleLogout.bind(root),
      {once: true}
    )
    await add()
    snackbar.show({message: 'Update', timeout: 0})
    expect(snackbar._current.message).toBe(saveUnknown)
    window.dispatchEvent(
      new CustomEvent('user:loggedout', {detail: {redirecting: true}})
    )
    expect(snackbar._current.message).toBe('Update')
    snackbar.dismiss()
    expect(snackbar._current).toBeNull()
  })

  it.each([
    {data: []},
    {data: [{new: {handle: 'wrong', gramps_id: 'S0001'}}]},
    {data: {find: true}},
  ])(
    'treats an unidentifiable 2xx create as unknown ($data)',
    async ({data}) => {
      const {add, seen, snackbar} = createHarness()
      createServer(() => request(201, data))
      await add()
      expect(seen.errors).toEqual([saveUnknown])
      expect(snackbar._current.timeout).toBe(0)
    }
  )

  it.each(['reset', 'account', 'tree'])(
    'forgets the handle after a %s change',
    async change => {
      const requests = createServer(reject, reject)
      const {add, appState, form} = createHarness()
      await add()
      if (change === 'reset') {
        form.shadowRoot.querySelector('md-outlined-button').click()
        form.isFormValid = true
      } else {
        localStorage.setItem(
          'access_token',
          `fixture.${btoa(
            JSON.stringify({
              sub: change === 'account' ? 'other' : undefined,
              tree: change === 'tree' ? 'other' : null,
              exp: 9999999999,
            })
          )}.fixture`
        )
        appState.auth.unpinTree()
      }
      await add()
      expect(requests.map(r => r.method)).toEqual(['POST', 'POST'])
      expect(requests[1].record.handle).not.toBe(requests[0].record.handle)
    }
  )
})
