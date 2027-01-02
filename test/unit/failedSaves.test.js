import {afterEach, describe, expect, it, vi} from 'vitest'
import {getInitialAppState, saveUnknown} from '../../src/appState.js'
import {getDraft, getSettings, saveDraft} from '../../src/api.js'
import {
  awaitTaskResponse,
  dispatchErrorMessage,
} from '../../src/taskResponse.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {GrampsjsViewObjectsBase} from '../../src/views/GrampsjsViewObjectsBase.js'
import '../../src/views/GrampsjsViewSource.js'
import '../../src/views/GrampsjsViewNewCitation.js'
import '../../src/views/GrampsjsViewNewEvent.js'
import '../../src/views/GrampsjsViewNewFamily.js'
import '../../src/views/GrampsjsViewNewMedia.js'
import '../../src/views/GrampsjsViewNewTask.js'
import '../../src/views/GrampsjsViewNewNote.js'
import '../../src/views/GrampsjsViewNewPerson.js'
import '../../src/views/GrampsjsViewNewPlace.js'
import '../../src/views/GrampsjsViewNewRepository.js'
import '../../src/views/GrampsjsViewNewSource.js'

const refused = 'Your change was not saved.'
const taskLocked =
  'Another task is already running on this tree. Try again once it has finished.'
const cutOff = status => ({
  status,
  ok: status >= 200 && status < 300,
  headers: new Headers(),
  json: reject,
})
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

  it('keeps live task-lock guidance and refresh when bulk-editing a list', async () => {
    const locked = {error: {type: 'task_locked', message: 'Locked'}}
    const requests = createServer(
      () => request(409, locked),
      () => request(409, locked)
    )
    const appState = getInitialAppState()
    appState.loadActiveTasks = vi.fn()
    const result = await appState.apiPost('/api/objects/delete-by-handle/', [])
    expect(result).toMatchObject({
      error: 'Locked',
      errorDetail: {response: locked},
    })
    expect(result).not.toHaveProperty('saveOutcome')
    expect(dispatchErrorMessage(appState, result)).toBe(taskLocked)

    const progress = {setError: vi.fn()}
    const view = Object.assign(document.createElement('section'), {
      appState,
      _objectsName: 'sources',
      _openProgress: () => progress,
    })
    const onError = vi.fn()
    view.addEventListener('grampsjs:error', onError)
    await GrampsjsViewObjectsBase.prototype._editObjects.call(
      view,
      ['fixture'],
      [{op: 'set_private', value: true}]
    )
    expect(requests[1]).toMatchObject({
      method: 'POST',
      url: '/api/objects/edit-by-handle/',
    })
    expect(progress.errorMessage).toBe(taskLocked)
    expect(onError.mock.calls[0][0].detail.message).toBe(taskLocked)
    expect(appState.loadActiveTasks).toHaveBeenCalledTimes(2)
  })

  it('refreshes edits with unreadable 2xx bodies as live does', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => cutOff(200))
    )
    const changed = vi.fn()
    window.addEventListener('db:changed', changed, {once: true})
    try {
      expect(
        await getInitialAppState().apiPut('/api/sources/fixture', {})
      ).toMatchObject({data: {}})
      expect(changed).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('db:changed', changed)
    }
  })

  it('keeps bulk actions on the live response path for unreadable 2xx bodies', async () => {
    createServer(
      () => cutOff(202),
      () => cutOff(206)
    )
    const appState = getInitialAppState()
    const prog = {setComplete: vi.fn(), setError: vi.fn()}
    const dispatch = async () => {
      const result = await appState.apiPost('/api/objects/edit-by-handle/', {})
      return awaitTaskResponse(appState, result, {prog})
    }

    expect(await dispatch()).toEqual({data: {}})
    expect(prog.setComplete).toHaveBeenCalledOnce()
    expect(await dispatch()).toEqual({error: 'Error 206'})
    expect(prog.setError).toHaveBeenCalledOnce()
  })

  it('keeps the translated live authorization reason unless the server provides one', async () => {
    createServer(
      () => request(403, {}),
      () => request(403, {message: 'Server reason.'})
    )
    const app = getInitialAppState()
    app.i18n.strings = {'Not authorized': 'Access declined'}
    expect(await app.apiPut('/api/sources/fixture', {})).toMatchObject({
      error: `${refused} Access declined`,
    })
    expect(await app.apiPut('/api/sources/fixture', {})).toMatchObject({
      error: `${refused} Server reason.`,
    })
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
  host.addEventListener('record:opened', e => {
    GrampsJs.prototype._handleRecordOpened?.call(root, e)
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
  const openSource = async (grampsId, active = true) => {
    appState.path = {page: 'source', pageId: grampsId}
    const view = document.createElement('grampsjs-view-source')
    view.appState = appState
    view.grampsId = grampsId
    view.active = active
    view.renderContent = () => ''
    shadow.append(view)
    if (!active) {
      await view.updateComplete
      await view._updateData()
    }
    await vi.waitFor(() => expect(view._data?.gramps_id).toBe(grampsId))
    await view.updateComplete
    return view
  }
  return {form, add, seen, snackbar, appState, root, openSource}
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
    ['source', 'edited'],
    ['person', 'edited'],
    ['source', 'unchanged'],
    ['source', 'reset'],
    ['source', 'left for another form'],
    ['source', 'reopened'],
  ])('handles a confirmed save with the %s form %s', async (type, state) => {
    const response = Promise.withResolvers()
    const requests = createServer(() => response.promise)
    const person = type === 'person'
    const {add, appState, form, seen, snackbar} = createHarness(type)
    const path = {page: `new_${type}`, pageId: ''}
    appState.path = path
    if (!person) form.data = {...fixture}
    const edited = person
      ? {...form.data, primary_name: {first_name: 'Ada'}}
      : {...fixture, title: 'Ada'}
    const first = add()
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    if (state !== 'unchanged') form.data = edited
    if (state === 'reset')
      form.shadowRoot.querySelector('md-outlined-button').click()
    if (state === 'left for another form') {
      form.active = false
      appState.path = {page: 'new_note', pageId: ''}
    }
    if (state === 'reopened') {
      appState.path = {page: 'new_note', pageId: ''}
      await form.updateComplete
      appState.path = path
    }
    const {record} = requests[0]
    const grampsId = person ? 'I0001' : 'S0001'
    response.resolve(
      request(201, [
        {new: {...(person ? record[0] : record), gramps_id: grampsId}},
      ])
    )
    await first

    if (state === 'edited') {
      const message =
        'The first version was saved. Your later changes were not.'
      expect(seen.notifications).toEqual([message])
      expect(snackbar._current).toMatchObject({message, action: null})
      expect(snackbar._current.timeout).toBeGreaterThan(0)
      expect(form.data).toEqual(edited)
      expect(seen.paths).toEqual([])
    } else {
      expect(seen.notifications).toEqual([])
      if (state === 'reset' || state === 'unchanged')
        expect(seen.paths).toEqual([`${type}/${grampsId}`])
    }
  })

  it('sends a changed person while Add is pending and leaves that form in place', async () => {
    const firstResponse = Promise.withResolvers()
    const secondResponse = Promise.withResolvers()
    const requests = createServer(
      () => firstResponse.promise,
      () => secondResponse.promise
    )
    const {add, form, seen} = createHarness('person')
    const iris = {...form.data, primary_name: {first_name: 'Iris'}}
    const ada = {...form.data, primary_name: {first_name: 'Ada'}}
    const reset = vi.spyOn(form, '_reset')
    const reply = (record, grampsId) =>
      request(201, [{new: {...record, gramps_id: grampsId}}])
    form.data = iris
    const first = add()
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    form.data = ada
    const second = add()
    try {
      await vi.waitFor(() => expect(requests).toHaveLength(2))
      const [original, changed] = requests.map(({record}) => record[0])
      expect(original.primary_name.first_name).toBe('Iris')
      expect(changed.primary_name.first_name).toBe('Ada')
      expect(changed.handle).not.toBe(original.handle)
      firstResponse.resolve(reply(original, 'I0001'))
      await first
      expect(form.data).toEqual(ada)
      expect(reset).not.toHaveBeenCalled()
      expect(seen.paths).toEqual([])
      expect(seen.notifications).toEqual([])
      secondResponse.resolve(reply(changed, 'I0002'))
      await second
      expect(seen.paths).toEqual(['person/I0002'])
      expect(reset).toHaveBeenCalledOnce()
    } finally {
      firstResponse.resolve(reply(requests[0]?.record[0], 'I0001'))
      secondResponse.resolve(reply(requests[1]?.record[0], 'I0002'))
      await Promise.all([first, second])
    }
  })

  it.each([
    {page: 'note', pageId: 'N0001', keepSubmitted: false},
    {page: 'new_source', pageId: '', keepSubmitted: true},
  ])(
    'keeps the draft opened later on $page',
    async ({page, pageId, keepSubmitted}) => {
      localStorage.setItem(
        'access_token',
        `fixture.${btoa(
          JSON.stringify({
            sub: 'fixture-editor',
            tree: 'fixture',
            exp: 9999999999,
          })
        )}.fixture`
      )
      const firstResponse = Promise.withResolvers()
      const secondResponse = Promise.withResolvers()
      const requests = createServer(
        () => firstResponse.promise,
        () => secondResponse.promise
      )
      const {add, appState, form} = createHarness()
      appState.path = {page: 'new_source', pageId: ''}
      form.data = {...fixture, title: 'Iris'}
      const first = add()
      await vi.waitFor(() => expect(requests).toHaveLength(1))
      form.shadowRoot.querySelector('md-outlined-button').click()
      form.data = {...fixture, title: 'Ada'}
      form.isFormValid = true
      const submittedKey = 'new_source::draft'
      const laterKey = `${page}:${pageId}:draft`
      saveDraft(submittedKey, 'Ada', '')
      const second = add()
      await vi.waitFor(() => expect(requests).toHaveLength(2))
      appState.path = {page, pageId}
      saveDraft(laterKey, 'Lin', '')
      firstResponse.resolve(request(400, {message: 'Invalid field.'}))
      await first
      secondResponse.resolve(
        request(201, [{new: {...requests[1].record, gramps_id: 'S0002'}}])
      )
      await second
      expect(getDraft(laterKey)?.data).toBe('Lin')
      if (!keepSubmitted) expect(getDraft(submittedKey)).toBeNull()
    }
  )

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

  it.each(['source', 'person'])(
    'sends a second %s after Reset while the first is pending and opens both as live does',
    async type => {
      localStorage.setItem(
        'access_token',
        `fixture.${btoa(
          JSON.stringify({
            sub: 'fixture-editor',
            tree: 'fixture',
            exp: 9999999999,
          })
        )}.fixture`
      )
      const firstResponse = Promise.withResolvers()
      const secondResponse = Promise.withResolvers()
      const requests = createServer(
        () => firstResponse.promise,
        () => secondResponse.promise
      )
      const {add, appState, form, seen} = createHarness(type)
      appState.dbInfo = {object_counts: {people: 0}}
      const refreshSettings = () => {
        appState.settings = getSettings()
      }
      const homePerson = type === 'person' ? 'X0001' : undefined
      const prefix = `new_${type}::`
      appState.path = {page: `new_${type}`, pageId: ''}
      const draftKey = `${prefix}draft`
      const reset = vi.spyOn(form, '_reset')
      const first = add()
      await vi.waitFor(() => expect(requests).toHaveLength(1))
      form.shadowRoot.querySelector('md-outlined-button').click()
      form.isFormValid = true
      saveDraft(draftKey, 'Replacement draft', '')
      const second = add()
      const resolve = (response, i) => {
        const record = requests[i]?.record
        response.resolve(
          request(201, [
            {
              new: {
                ...(Array.isArray(record) ? record[0] : record),
                gramps_id: `X000${i + 1}`,
              },
            },
          ])
        )
      }
      window.addEventListener('settings:changed', refreshSettings)
      try {
        await vi.waitFor(() => expect(requests).toHaveLength(2))
        const handle = ({record}) =>
          (Array.isArray(record) ? record[0] : record).handle
        expect(handle(requests[1])).not.toBe(handle(requests[0]))
        resolve(firstResponse, 0)
        await first
        expect(seen.paths).toEqual([`${type}/X0001`])
        expect(getDraft(draftKey)?.data).toBe('Replacement draft')
        expect(reset).toHaveBeenCalledOnce()
        expect(appState.settings.homePerson).toBe(homePerson)
        await add()
        expect(requests).toHaveLength(2)
        resolve(secondResponse, 1)
        await second
        expect(seen.paths).toEqual([`${type}/X0001`, `${type}/X0002`])
        expect(reset).toHaveBeenCalledTimes(2)
        expect(appState.settings.homePerson).toBe(homePerson)
      } finally {
        resolve(firstResponse, 0)
        resolve(secondResponse, 1)
        await Promise.all([first, second])
        window.removeEventListener('settings:changed', refreshSettings)
      }
    }
  )

  it('sets the home person when a retry finds the first person after Reset', async () => {
    const lookup = Promise.withResolvers()
    const requests = createServer(reject, duplicate, () => lookup.promise)
    const {add, appState, form, seen} = createHarness('person')
    appState.dbInfo = {object_counts: {people: 0}}
    await add()
    const retry = add()
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    form.shadowRoot.querySelector('md-outlined-button').click()
    lookup.resolve(request(200, {...requests[0].record[0], gramps_id: 'X0001'}))
    await retry
    expect(seen.paths).toEqual(['person/X0001'])
    expect(getSettings().homePerson).toBe('X0001')
  })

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

  it.each([
    [
      'source',
      400,
      'sources',
      'S0001',
      {error: {message: 'Error while adding object'}},
    ],
    ['person', 400, 'people', 'I0001', {message: 'Error while adding object'}],
    ['source', 409, 'sources', 'S0001', {message: 'Handle already exists.'}],
  ])(
    'recovers a %s stored before the browser replay received a %i duplicate',
    async (type, status, endpoint, grampsId, body) => {
      const stored = new Map()
      const sends = []
      const send = payload => {
        const [record] = Array.isArray(payload) ? payload : [payload]
        sends.push(record)
        if (stored.has(record.handle)) return request(status, body)
        const saved = {...record, gramps_id: grampsId}
        stored.set(record.handle, saved)
        return request(201, [{new: saved}])
      }
      const requests = createServer(
        payload => {
          // The browser loses the first answer and resends the same POST.
          send(payload)
          return send(payload)
        },
        send,
        () => request(200, stored.get(sends[0].handle))
      )
      const {form, add, seen, snackbar} = createHarness(type)
      const draft =
        type === 'person'
          ? {...form.data, primary_name: {first_name: 'Fixture given name'}}
          : {...fixture}
      form.data = draft
      await add()

      const {handle} = sends[0]
      expect(handle).toEqual(expect.any(String))
      expect(sends).toEqual([sends[0], sends[0]])
      expect(requests.map(r => r.method)).toEqual(['POST'])
      expect(Array.isArray(requests[0].record)).toBe(type === 'person')
      expect(sends[0]).toMatchObject(draft)
      expect(form.data).toEqual(draft)
      expect(seen).toEqual({
        errors: [saveUnknown],
        notifications: [],
        paths: [],
      })
      expect(snackbar._current).toMatchObject({
        message: saveUnknown,
        timeout: 0,
      })

      await add()
      expect(requests.map(r => r.method)).toEqual(['POST', 'POST', 'GET'])
      expect(requests[2]).toMatchObject({
        url: `/api/${endpoint}/${handle}`,
        cache: 'no-store',
      })
      expect(sends).toEqual([sends[0], sends[0], sends[0]])
      expect(stored.size).toBe(1)
      expect(seen.paths).toEqual([`${type}/${grampsId}`])
      expect(seen.errors).toEqual([saveUnknown])
      expect(seen.notifications).toEqual([alreadySaved])
      expect(snackbar._current.message).toBe(alreadySaved)
    }
  )

  it.each([
    [400, 'Invalid field.'],
    [400, 'Error while adding object.'],
    [409, 'Different conflict.'],
    [403, 'Handle already exists.'],
    [422, 'Error while adding object'],
  ])(
    'reports an ordinary first refusal (%i, %s) and uses a fresh handle',
    async (status, reason) => {
      const requests = createServer(
        () => request(status, {message: reason}),
        record => request(201, [{new: {...record, gramps_id: 'S0002'}}])
      )
      const {form, add, seen} = createHarness()
      form.data = {...fixture}
      await add()
      expect(requests.map(r => r.method)).toEqual(['POST'])
      expect(seen).toEqual({
        errors: [`${refused} ${reason}`],
        notifications: [],
        paths: [],
      })
      expect(form.data.title).toBe(fixture.title)
      await add()
      expect(requests.map(r => r.method)).toEqual(['POST', 'POST'])
      expect(requests[1].record.handle).not.toBe(requests[0].record.handle)
      expect(seen.paths).toEqual(['source/S0002'])
    }
  )

  it.each([
    [400, () => cutOff(400)],
    [409, () => new Response('{"message":', {status: 409})],
  ])(
    'keeps the form and handle after an unreadable first %i',
    async (_, answer) => {
      let stored
      const requests = createServer(
        record => {
          stored = {...record, gramps_id: 'S0001'}
          return answer()
        },
        duplicate,
        () => request(200, stored)
      )
      const {form, add, seen, snackbar} = createHarness()
      form.data = {...fixture}
      await add()
      expect(form.data).toEqual(fixture)
      expect(seen.errors).toEqual([saveUnknown])
      expect(snackbar._current.message).toBe(saveUnknown)
      expect(seen.paths).toEqual([])

      await add()
      expect(requests.map(({method}) => method)).toEqual([
        'POST',
        'POST',
        'GET',
      ])
      expect(requests[1].record.handle).toBe(stored.handle)
      expect(requests[2]).toMatchObject({
        url: `/api/sources/${stored.handle}`,
        cache: 'no-store',
      })
      expect(seen.paths).toEqual(['source/S0001'])
      expect(seen.notifications).toEqual([alreadySaved])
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
      () => request(200, stored),
      () => request(200, [stored])
    )
    const {form, add, seen, snackbar, openSource} = createHarness()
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
    await openSource('S0001')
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

  it('clears the message when normal navigation opens the saved handle by Gramps ID', async () => {
    let handle
    const requests = createServer(
      record => {
        handle = record.handle
        return reject()
      },
      () => request(200, [{handle: 'other', gramps_id: 'S0002'}]),
      () => request(200, [{handle, gramps_id: 'S0001'}])
    )
    const {add, seen, snackbar, openSource} = createHarness()
    await add()
    expect(snackbar._current.timeout).toBe(0)
    await openSource('S0002')
    expect(snackbar._current.message).toBe(saveUnknown)
    const view = await openSource('S0001', false)
    expect(snackbar._current.message).toBe(saveUnknown)
    view.active = true
    await view.updateComplete
    expect(requests.map(r => r.method)).toEqual(['POST', 'GET', 'GET'])
    expect(seen.paths).toEqual([])
    expect(snackbar._current).toBeNull()
  })

  it.each(['source', 'person', 'place', 'repository', 'citation', 'note'])(
    'refreshes an unreadable 2xx like live and leaves the %s create unknown',
    async type => {
      const changed = vi.fn()
      window.addEventListener('db:changed', changed, {once: true})
      createServer(() => cutOff(201))
      try {
        const {add, seen, snackbar} = createHarness(type)
        await add()
        expect(seen.errors).toEqual([saveUnknown])
        expect(seen.paths).toEqual([])
        expect(snackbar._current.timeout).toBe(0)
        expect(changed).toHaveBeenCalledOnce()
      } finally {
        window.removeEventListener('db:changed', changed)
      }
    }
  )

  it.each([() => cutOff(201), () => request(201, [])])(
    'does not show Saved when the create response cannot confirm a save',
    async answer => {
      createServer(answer)
      const {add, root, seen} = createHarness()
      root._saving = false
      root._saveComplete = false
      const changed = GrampsJs.prototype._handleRequestsChanged.bind(root)
      window.addEventListener('requests:changed', changed)
      try {
        await add()
        expect(seen.errors).toEqual([saveUnknown])
        expect(root._saving).toBe(false)
        expect(root._saveComplete).toBe(false)
      } finally {
        clearTimeout(root._saveCompleteTimer)
        window.removeEventListener('requests:changed', changed)
      }
    }
  )

  it('does not show Saved when a parallel edit completes after an unknown create', async () => {
    const edit = Promise.withResolvers()
    const requests = createServer(
      () => edit.promise,
      () => cutOff(201)
    )
    const {add, appState, root, seen} = createHarness()
    root._saving = false
    root._saveComplete = false
    const changed = GrampsJs.prototype._handleRequestsChanged.bind(root)
    window.addEventListener('requests:changed', changed)
    const editSave = appState.apiPut('/api/sources/fixture', {})
    try {
      await vi.waitFor(() => expect(requests).toHaveLength(1))
      await add()
      expect(seen.errors).toEqual([saveUnknown])
      edit.resolve(request(200, {}))
      await editSave
      expect(root._saving).toBe(false)
      expect(root._saveComplete).toBe(false)
    } finally {
      edit.resolve(request(200, {}))
      await editSave
      clearTimeout(root._saveCompleteTimer)
      window.removeEventListener('requests:changed', changed)
    }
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

it.each(['media', 'event', 'family', 'task'])(
  'keeps the live Not authorized reason in the %s form after a bare 403',
  async type => {
    const requests = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url, {method}) => {
        requests.push([method, new URL(url).pathname])
        return request(403, {})
      })
    )
    const {form, add, seen} = createHarness(type)
    await form.updateComplete
    const endpoints = {
      media: '/api/media/',
      event: '/api/events/',
      family: '/api/objects/',
      task: '/api/objects/',
    }
    if (type === 'media') {
      const upload = document.createElement('input')
      upload.id = 'upload'
      Object.defineProperty(upload, 'files', {
        value: [new File(['fixture'], 'fixture.jpg', {type: 'image/jpeg'})],
      })
      form.shadowRoot.append(upload)
    } else if (type === 'family') {
      for (const id of ['father-slot', 'mother-slot']) {
        const slot = Object.assign(document.createElement('div'), {
          id,
          getData: () => ({handle: id}),
        })
        form.shadowRoot.append(slot)
      }
      form._childKeys = []
    } else if (type === 'task') {
      form._todoTagHandle = 'fixture-tag'
    }
    await add()
    await vi.waitFor(() => expect(seen.errors).toHaveLength(1))
    expect(seen.errors[0]).toContain(`${refused} Not authorized`)
    expect(requests).toEqual([['POST', endpoints[type]]])
    expect(seen.paths).toEqual([])
  }
)
