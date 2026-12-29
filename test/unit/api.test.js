import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'
import {
  apiGet,
  apiGetTokens,
  apiRegisterUser,
  apiResetPassword,
  apiGetOIDCConfig,
  apiGetRegistrationEnabled,
  apiOIDCLogin,
  apiPutPostDelete,
  Auth,
  createFirstTree,
  getSettings,
  isTreeMismatch,
  REGISTER_RETRY_DELAY_MS,
  TreeMismatchError,
  updateSettings,
  updateTaskStatus,
} from '../../src/api.js'
import {companionRequest} from '../../src/companionApi.js'
import {getInitialAppState} from '../../src/appState.js'

// jwtDecode only base64-decodes the payload, so no signature is needed.
function makeFakeJwt(claims) {
  const encode = obj =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '')
  return `${encode({alg: 'HS256', typ: 'JWT'})}.${encode(claims)}.sig`
}

// Far-future expiry, so Auth treats the token as fresh and skips refreshing.
const exp = 9999999999

describe('recovering authenticated requests after a 401', () => {
  const oldToken = makeFakeJwt({exp, tree: 'tree-1'})
  const newToken = makeFakeJwt({exp, tree: 'tree-1', version: 1})
  const refreshUrl = expect.stringMatching(/\/api\/token\/refresh\/$/)
  const reply = (status, data, headers = {}) =>
    new Response(JSON.stringify(data), {status, headers})
  const revoked = () => reply(401, {message: 'Token has been revoked'})
  const refreshed = () => reply(200, {access_token: newToken})
  let auth
  let fetchMock
  let loggedOut

  beforeEach(() => {
    localStorage.setItem('access_token', oldToken)
    localStorage.setItem('access_token_expires', '123')
    localStorage.setItem('refresh_token', 'refresh')
    localStorage.setItem('id_token', 'id')
    auth = new Auth()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    loggedOut = vi.fn()
    window.addEventListener('user:loggedout', loggedOut)
  })

  afterEach(() => {
    window.removeEventListener('user:loggedout', loggedOut)
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('refreshes after an early 401 and retries the conditional GET once', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(new Response(null, {status: 304}))

    expect(
      await apiGet(auth, '/api/people/', {etag: '"cached"'})
    ).toMatchObject({
      notModified: true,
    })
    const [[url, original], [refresh, refreshRequest], [retryUrl, retry]] =
      fetchMock.mock.calls
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(refresh).toEqual(refreshUrl)
    expect(refreshRequest.headers.Authorization).toBe('Bearer refresh')
    expect(original.headers.Authorization).toBe(`Bearer ${oldToken}`)
    expect(retryUrl).toBe(url)
    expect(retry).toEqual({
      ...original,
      headers: {...original.headers, Authorization: `Bearer ${newToken}`},
    })
  })

  it.each(['any', 'timeout'])(
    'refreshes a stale token without AbortSignal.%s',
    async unavailable => {
      const stale = makeFakeJwt({exp: 1, tree: 'tree-1'})
      localStorage.setItem('access_token', stale)
      const staleAuth = new Auth()
      const Signal = AbortSignal
      vi.stubGlobal(
        'AbortSignal',
        Object.defineProperty(class extends Signal {}, unavailable, {
          value: undefined,
        })
      )
      fetchMock.mockResolvedValueOnce(refreshed())
      await expect(staleAuth.getValidAccessToken()).resolves.toBe(newToken)
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        refreshUrl,
        expect.objectContaining({signal: expect.any(Signal)})
      )
    }
  )

  it('clears a revoked grant after a vote 401 without resending the vote', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(reply(403, {}))
    await expect(
      companionRequest(auth, '/items/synthetic/agree', {
        method: 'POST',
        body: {revision: 3},
      })
    ).rejects.toMatchObject({status: 401, message: 'Please sign in again.'})
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/companion/api/items/synthetic/agree',
      refreshUrl,
    ])
    expect(auth.accessToken).toBeNull()
    expect(loggedOut).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({detail: {sessionExpired: true}})
    )
  })

  it('prompts for sign-in after a vote 401 when no refresh grant exists', async () => {
    localStorage.removeItem('refresh_token')
    const accessOnly = new Auth()
    fetchMock.mockResolvedValueOnce(revoked())
    await expect(
      companionRequest(accessOnly, '/items/synthetic/agree', {method: 'POST'})
    ).rejects.toMatchObject({status: 401, message: 'Please sign in again.'})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(loggedOut).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({detail: {sessionExpired: true}})
    )
  })

  it('shares one refresh across simultaneous API and companion 401s', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockImplementation(async (_, {headers}) =>
        reply(200, {
          usedNewToken: headers.Authorization === `Bearer ${newToken}`,
        })
      )

    const [people, items] = await Promise.all([
      apiGet(auth, '/api/people/'),
      companionRequest(auth, '/items'),
    ])
    expect(people.data).toEqual({usedNewToken: true})
    expect(items).toEqual({usedNewToken: true})
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(fetchMock.mock.calls[2][0]).toEqual(refreshUrl)
  })

  it('reuses the new token when an overlapping 401 arrives after refresh', async () => {
    let rejectSecondRequest
    const secondResponse = new Promise(resolve => {
      rejectSecondRequest = () => resolve(revoked())
    })
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockReturnValueOnce(secondResponse)
      .mockResolvedValueOnce(refreshed())
      .mockImplementation(async (_, {headers}) =>
        reply(200, {
          usedNewToken: headers.Authorization === `Bearer ${newToken}`,
        })
      )

    const first = apiGet(auth, '/api/people/')
    const second = apiGet(auth, '/api/families/')
    expect((await first).data).toEqual({usedNewToken: true})
    rejectSecondRequest()
    expect((await second).data).toEqual({usedNewToken: true})
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it.each([401, 403])('logs out once when refresh returns %s', async status => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(reply(status, {message: 'Raw refresh error'}))

    const [people, companion] = await Promise.allSettled([
      apiGet(auth, '/api/people/'),
      companionRequest(auth, '/items'),
    ])
    expect(people).toMatchObject({
      status: 'fulfilled',
      value: {error: 'Please sign in again.'},
    })
    expect(companion).toMatchObject({
      status: 'rejected',
      reason: {status: 401, message: 'Please sign in again.'},
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(loggedOut).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({detail: {sessionExpired: true}})
    )
    const tokens = [
      'access_token',
      'access_token_expires',
      'refresh_token',
      'id_token',
    ]
    expect(tokens.map(key => localStorage.getItem(key))).toEqual([
      null,
      null,
      null,
      null,
    ])
  })

  it('replays a keyed mutation once and stops if its retry still returns 401', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(reply(401, {message: 'Fresh token required'}))

    const result = await apiPutPostDelete(
      auth,
      'POST',
      '/api/people/',
      {name: 'Synthetic Person'},
      {requireFresh: true, headers: {'Idempotency-Key': 'synthetic-key'}}
    )
    expect(result.error).toBe('Fresh token required')
    expect(result.errorDetail.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [url, first] = fetchMock.mock.calls[0]
    expect(fetchMock.mock.calls[2]).toEqual([
      url,
      {
        ...first,
        headers: {...first.headers, Authorization: `Bearer ${newToken}`},
      },
    ])
    expect(loggedOut).not.toHaveBeenCalled()
  })

  it.each([200, 403])(
    'discards a native %s body read across a session replacement',
    async status => {
      fetchMock.mockResolvedValueOnce({
        status,
        headers: new Headers(),
        json: async () => {
          localStorage.setItem('refresh_token', 'replacement')
          return {message: 'synthetic previous account data'}
        },
      })

      const result = await apiGet(auth, '/api/people/')
      expect(result).toMatchObject({
        error: 'Please sign in again.',
        errorDetail: {status: 401, response: undefined},
      })
      expect(result).not.toHaveProperty('data')
    }
  )

  it('discards companion error details after reading a retried response', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => {
          localStorage.setItem('refresh_token', 'replacement')
          return {item: {id: 'synthetic-item'}, message: 'Previous account'}
        },
      })

    await expect(companionRequest(auth, '/items')).rejects.toMatchObject({
      status: 401,
      message: 'Please sign in again.',
      item: undefined,
    })
  })

  it.each([201, 202])(
    'suppresses save and database events for a late write body (%s)',
    async status => {
      const app = getInitialAppState()
      const changes = vi.fn()
      const requests = vi.fn()
      window.addEventListener('db:changed', changes)
      window.addEventListener('requests:changed', requests)
      fetchMock.mockResolvedValueOnce({
        status,
        headers: new Headers({'Content-Type': 'text/plain'}),
        text: async () => {
          localStorage.setItem('refresh_token', 'replacement')
          return 'synthetic previous account data'
        },
        json: async () => {
          localStorage.setItem('refresh_token', 'replacement')
          return {task: {id: 'synthetic-task'}}
        },
      })
      try {
        const result = await app.apiPost(
          '/api/people/',
          {},
          {
            acceptTextResult: true,
          }
        )
        expect(result).toHaveProperty('error', 'Please sign in again.')
        expect(result).not.toHaveProperty('task')
        expect(result.errorDetail.response).toBeUndefined()
        expect(changes).not.toHaveBeenCalled()
        expect(requests).toHaveBeenCalledTimes(1)
      } finally {
        window.removeEventListener('db:changed', changes)
        window.removeEventListener('requests:changed', requests)
      }
    }
  )

  it('does not publish a task result after the polling session is replaced', async () => {
    fetchMock.mockResolvedValueOnce({
      status: 200,
      headers: new Headers(),
      json: async () => {
        localStorage.setItem('refresh_token', 'replacement')
        return {state: 'SUCCESS', result_object: {value: 'previous account'}}
      },
    })
    const notify = vi.fn()
    await updateTaskStatus(auth, 'synthetic-task', notify, 0, 1)
    expect(notify).not.toHaveBeenCalled()
  })

  it('does not send a same-tree write with a replacement account before storage notification', async () => {
    const replacement = makeFakeJwt({exp, tree: 'tree-1', sub: 'account-2'})
    fetchMock.mockResolvedValueOnce(
      reply(200, {
        access_token: replacement,
        refresh_token: 'replacement',
      })
    )
    await apiGetTokens('account-2', 'synthetic-password')
    fetchMock.mockResolvedValueOnce(reply(201, {}))
    const result = await apiPutPostDelete(auth, 'POST', '/api/people/', {})
    expect(result).toHaveProperty('error', 'Please sign in again.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('lets local reauthentication send immediately and cancels the old refresh', async () => {
    let signal
    let resolveRefresh
    const oldRefresh = new Promise(resolve => {
      resolveRefresh = resolve
    })
    fetchMock
      .mockImplementationOnce((_, options) => {
        signal = options.signal
        return oldRefresh
      })
      .mockResolvedValueOnce(
        reply(200, {
          access_token: newToken,
          refresh_token: 'replacement',
        })
      )
      .mockResolvedValueOnce(reply(200, {current: true}))
    const old = auth.getValidAccessToken(true).catch(error => error)
    try {
      await apiGetTokens('account-1', 'synthetic-password', auth)
      const current = apiGet(auth, '/api/people/')
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
      expect(await current).toMatchObject({data: {current: true}})
      expect(signal?.aborted).toBe(true)
    } finally {
      resolveRefresh(reply(403, {}))
      await old
    }
    expect(await old).toMatchObject({name: 'SessionExpiredError'})
    expect(loggedOut).not.toHaveBeenCalled()
  })

  it.each(['native', 'companion'])(
    'does not replay an unkeyed %s POST after a 401',
    async kind => {
      fetchMock
        .mockResolvedValueOnce(revoked())
        .mockResolvedValueOnce(refreshed())
        .mockResolvedValueOnce(reply(201, {created: true}))
      if (kind === 'native') {
        expect(
          await apiPutPostDelete(auth, 'POST', '/api/people/', {})
        ).toMatchObject({errorDetail: {status: 401}})
      } else {
        await expect(
          companionRequest(auth, '/items', {
            method: 'POST',
            body: {},
          })
        ).rejects.toMatchObject({status: 401})
      }
      expect(
        fetchMock.mock.calls.filter(([url]) => !url.endsWith('/refresh/'))
      ).toHaveLength(1)
    }
  )

  it('replays an idempotent PUT after refresh', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(reply(200, {updated: true}))
    const result = await apiPutPostDelete(auth, 'PUT', '/api/people/fixture', {
      private: true,
    })
    expect(result).toMatchObject({data: {updated: true}})
    expect(fetchMock.mock.calls.map(([, options]) => options.method)).toEqual([
      'PUT',
      'POST',
      'PUT',
    ])
  })

  it('replays companion creation with exactly the same submission key and body', async () => {
    fetchMock
      .mockResolvedValueOnce(revoked())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(reply(201, {item: {id: 'synthetic-item'}}))
    expect(
      await companionRequest(auth, '/items', {
        method: 'POST',
        body: {kind: 'birth'},
        idempotencyKey: 'synthetic-submission',
      })
    ).toEqual({item: {id: 'synthetic-item'}})
    const [first, , retry] = fetchMock.mock.calls
    expect(first[1].headers['Idempotency-Key']).toBe('synthetic-submission')
    expect(retry[1].headers['Idempotency-Key']).toBe('synthetic-submission')
    expect(retry[1].body).toBe(first[1].body)
  })

  it('does not retry a request after a different session has signed in', async () => {
    fetchMock.mockImplementationOnce(async () => {
      localStorage.setItem('access_token', newToken)
      localStorage.setItem('refresh_token', 'different-session')
      return revoked()
    })

    expect(await apiGet(auth, '/api/people/')).toMatchObject({
      error: 'Please sign in again.',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('access_token')).toBe(newToken)
    expect(loggedOut).not.toHaveBeenCalled()
  })
})

describe('apiGet authentication', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: () => Promise.resolve({}),
        headers: {get: () => null},
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('includes Authorization header when auth is provided', async () => {
    const mockAuth = {
      getValidAccessToken: vi.fn().mockResolvedValue('test-token'),
    }

    await apiGet(mockAuth, '/api/tasks/test-123')

    expect(fetch).toHaveBeenCalled()
    const [, options] = fetch.mock.calls[0]
    expect(options.headers).to.have.property(
      'Authorization',
      'Bearer test-token'
    )
  })

  it('aborts a page read and discards the response without ending the session', async () => {
    const page = new AbortController()
    const session = new AbortController()
    const response = Promise.withResolvers()
    const json = vi.fn(async () => ({private: 'old grant'}))
    fetch.mockReturnValueOnce(response.promise)
    const auth = {
      session: {signal: session.signal},
      getValidAccessToken: async () => 'test-token',
    }
    const read = apiGet(auth, '/api/people/', {signal: page.signal})
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const [, options] = fetch.mock.calls[0]
    page.abort()
    expect(options.signal.aborted).toBe(true)
    expect(session.signal.aborted).toBe(false)
    response.resolve({status: 200, json})
    expect(await read).not.toHaveProperty('data')
    expect(json).not.toHaveBeenCalled()
  })

  it('returns an error when auth is undefined and backend returns 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 401,
        ok: false,
        statusText: 'Unauthorized',
        json: () => Promise.resolve({error: {message: 'Unauthorized'}}),
        headers: {get: () => null},
      })
    )

    const result = await apiGet(undefined, '/api/tasks/test-123')

    expect(result.error).toBeDefined()
    expect(result.error).to.be.a('string')
  })
})

describe('apiGet conditional requests', () => {
  const mockAuth = {
    getValidAccessToken: vi.fn().mockResolvedValue('test-token'),
  }

  function stubResponse(status, headers = {}) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status,
        ok: status === 200,
        statusText: '',
        json: () =>
          status === 304
            ? Promise.reject(new SyntaxError('empty body'))
            : Promise.resolve([{id: 1}]),
        headers: {get: name => headers[name] ?? null},
      })
    )
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends no If-None-Match without an etag', async () => {
    stubResponse(200)
    await apiGet(mockAuth, '/api/transactions/history/')
    const [, options] = fetch.mock.calls[0]
    expect(options.headers).not.to.have.property('If-None-Match')
  })

  it('sends If-None-Match and reports a 304 as not modified', async () => {
    stubResponse(304, {ETag: '"abc"', 'X-Total-Count': '7'})
    const result = await apiGet(mockAuth, '/api/transactions/history/', {
      etag: '"abc"',
    })
    const [, options] = fetch.mock.calls[0]
    expect(options.headers).to.have.property('If-None-Match', '"abc"')
    expect(result).to.deep.equal({
      notModified: true,
      total_count: '7',
      etag: '"abc"',
    })
  })

  it('returns data and the new etag on a 200', async () => {
    stubResponse(200, {ETag: '"def"', 'X-Total-Count': '1'})
    const result = await apiGet(mockAuth, '/api/transactions/history/', {
      etag: '"abc"',
    })
    expect(result).to.deep.equal({
      data: [{id: 1}],
      total_count: '1',
      etag: '"def"',
    })
  })
})

describe('apiGetTokens error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    [401, {error: {type: 'ambiguous_credentials'}}],
    [401, {error: {type: 'account_disabled'}}],
    [403, {error: {type: 'invalid_credentials'}}],
    [403, null],
  ])(
    'keeps the generic credentials error for %i with %j',
    async (status, body) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            new Response(body && JSON.stringify(body), {status})
          )
      )

      const result = await apiGetTokens('synthetic-user', 'synthetic-password')
      expect(result).toEqual({error: 'Wrong username or password'})
    }
  )

  it('returns error.message from JSON body on non-200 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 422,
        statusText: 'UNPROCESSABLE ENTITY',
        json: () =>
          Promise.resolve({
            error: {
              message: 'username: Missing data for required field.',
            },
          }),
      })
    )

    const result = await apiGetTokens('', '')
    expect(result.error).toBe('username: Missing data for required field.')
  })

  it('falls back to statusText when JSON body has no error.message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 503,
        statusText: 'Service Unavailable',
        json: () => Promise.resolve({}),
      })
    )

    const result = await apiGetTokens('user', 'pass')
    expect(result.error).toBe('Service Unavailable')
  })

  it('falls back to Error <status> when JSON parse fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 503,
        statusText: '',
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
    )

    const result = await apiGetTokens('user', 'pass')
    expect(result.error).toBe('Error 503')
  })

  it('surfaces JSON parse failure on 200 response as an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        statusText: 'OK',
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
    )

    const result = await apiGetTokens('user', 'pass')
    expect(result.error).toBeDefined()
    expect(result.error).not.toBe('Access token missing in response')
  })
})

describe('createFirstTree', () => {
  function makeAppState({postResult, putResult} = {}) {
    return {
      apiPost: vi
        .fn()
        .mockResolvedValue(postResult ?? {data: {id: 'tree-123'}}),
      apiPut: vi.fn().mockResolvedValue(putResult ?? {data: {}}),
      refreshTokenIfNeeded: vi.fn().mockResolvedValue(undefined),
    }
  }

  it('creates the tree, assigns it, and refreshes the token', async () => {
    const appState = makeAppState()

    const result = await createFirstTree(appState, 'My Family Tree')

    expect(appState.apiPost).toHaveBeenCalledWith(
      '/api/trees/',
      {name: 'My Family Tree'},
      {dbChanged: false}
    )
    expect(appState.apiPut).toHaveBeenCalledWith(
      '/api/users/-/',
      {tree: 'tree-123'},
      {dbChanged: false}
    )
    expect(appState.refreshTokenIfNeeded).toHaveBeenCalledWith(true)
    expect(result).toEqual({})
  })

  it('propagates an error from creating the tree without assigning it', async () => {
    const appState = makeAppState({postResult: {error: 'Tree is required'}})

    const result = await createFirstTree(appState, 'My Family Tree')

    expect(result).toEqual({error: 'Tree is required'})
    expect(appState.apiPut).not.toHaveBeenCalled()
    expect(appState.refreshTokenIfNeeded).not.toHaveBeenCalled()
  })

  it('returns an error without assigning when the created tree has no id', async () => {
    const appState = makeAppState({postResult: {data: {}}})

    const result = await createFirstTree(appState, 'My Family Tree')

    expect(result.error).to.be.a('string')
    expect(appState.apiPut).not.toHaveBeenCalled()
    expect(appState.refreshTokenIfNeeded).not.toHaveBeenCalled()
  })

  it('propagates an error from assigning the tree without refreshing the token', async () => {
    const appState = makeAppState({putResult: {error: 'Not authorized'}})

    const result = await createFirstTree(appState, 'My Family Tree')

    expect(result).toEqual({error: 'Not authorized'})
    expect(appState.refreshTokenIfNeeded).not.toHaveBeenCalled()
  })
})

describe('apiResetPassword error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns error.message from JSON body on unexpected status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 422,
        statusText: 'UNPROCESSABLE ENTITY',
        json: () =>
          Promise.resolve({error: {message: 'username: Missing field.'}}),
      })
    )

    const result = await apiResetPassword('user')
    expect(result.error).toBe('username: Missing field.')
  })

  it('falls back to statusText when response body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 400,
        statusText: 'Bad Request',
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
    )

    const result = await apiResetPassword('user')
    expect(result.error).toBe('Bad Request')
  })
})

describe('apiRegisterUser error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns error.message from JSON body on non-201 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 422,
        statusText: 'UNPROCESSABLE ENTITY',
        json: () =>
          Promise.resolve({error: {message: 'password: Missing field.'}}),
      })
    )

    const result = await apiRegisterUser('user', 'pass', '', '', '')
    expect(result.error).toBe('password: Missing field.')
  })

  it('falls back to statusText when JSON body has no error.message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({}),
      })
    )

    const result = await apiRegisterUser('user', 'pass', '', '', '')
    expect(result.error).toBe('Internal Server Error')
  })
})

describe('e-mail language', () => {
  const created = {status: 201, json: () => Promise.resolve({})}
  // how API versions before 3.27.0 refuse the locale field
  const unknownLocale = {
    status: 422,
    statusText: 'UNPROCESSABLE ENTITY',
    json: () =>
      Promise.resolve({
        error: {
          message: 'json: locale: Unknown field.',
          messages: {json: {locale: ['Unknown field.']}},
        },
      }),
  }
  const body = call => JSON.parse(call[1].body)

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('asks for the password reset e-mail in the given language', async () => {
    const fetchMock = vi.fn().mockResolvedValue(created)
    vi.stubGlobal('fetch', fetchMock)
    await apiResetPassword('user', 'pt_BR')
    expect(body(fetchMock.mock.calls[0])).toEqual({
      identifier: 'user',
      lang: 'pt_BR',
    })
  })

  it('sends no language for the password reset without one', async () => {
    const fetchMock = vi.fn().mockResolvedValue(created)
    vi.stubGlobal('fetch', fetchMock)
    await apiResetPassword('user')
    expect(body(fetchMock.mock.calls[0])).toEqual({identifier: 'user'})
  })

  it('sends the language with the registration', async () => {
    const fetchMock = vi.fn().mockResolvedValue(created)
    vi.stubGlobal('fetch', fetchMock)
    const result = await apiRegisterUser('user', 'pw', 'a@b.c', 'A', 't', 'de')
    expect(result).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(body(fetchMock.mock.calls[0])).toEqual({
      password: 'pw',
      email: 'a@b.c',
      full_name: 'A',
      tree: 't',
      locale: 'de',
    })
  })

  it('registers again without the language if the API refuses it', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unknownLocale)
      .mockResolvedValueOnce(created)
    vi.stubGlobal('fetch', fetchMock)
    const promise = apiRegisterUser('user', 'pw', 'a@b.c', 'A', '', 'de')
    await vi.advanceTimersByTimeAsync(REGISTER_RETRY_DELAY_MS)
    expect(await promise).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(body(fetchMock.mock.calls[0]).locale).toBe('de')
    expect(body(fetchMock.mock.calls[1])).toEqual({
      password: 'pw',
      email: 'a@b.c',
      full_name: 'A',
    })
  })

  it('reports the error of the second registration attempt', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unknownLocale)
      .mockResolvedValueOnce({status: 409, json: () => Promise.resolve({})})
    vi.stubGlobal('fetch', fetchMock)
    const promise = apiRegisterUser('user', 'pw', 'a@b.c', 'A', '', 'de')
    await vi.advanceTimersByTimeAsync(REGISTER_RETRY_DELAY_MS)
    expect(await promise).toEqual({
      error: 'Username or e-mail already taken.',
    })
  })

  it('does not register again after other validation errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 422,
      json: () =>
        Promise.resolve({
          error: {
            message: 'json: email: Missing data.',
            messages: {json: {email: ['Missing data.']}},
          },
        }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await apiRegisterUser('user', 'pw', '', 'A', '', 'de')
    expect(result.error).toBe('json: email: Missing data.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('apiGetRegistrationEnabled', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubFetch = response => {
    const fetchMock = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('reports what the server says', async () => {
    for (const enabled of [true, false]) {
      stubFetch({ok: true, status: 200, json: () => Promise.resolve({enabled})})
      expect(await apiGetRegistrationEnabled()).toBe(enabled)
    }
  })

  it('asks about the given tree', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: () => Promise.resolve({enabled: true}),
    })
    await apiGetRegistrationEnabled('tree a')
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/api\/register\/config\/\?tree=tree\+a$/
    )
  })

  it('asks without a tree when none is given', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: () => Promise.resolve({enabled: true}),
    })
    await apiGetRegistrationEnabled()
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/register\/config\/$/)
  })

  it('resolves to null for a backend without the endpoint', async () => {
    stubFetch({ok: false, status: 404, json: () => Promise.resolve({})})
    expect(await apiGetRegistrationEnabled()).toBeNull()
  })

  it('resolves to null without a boolean answer', async () => {
    stubFetch({ok: true, status: 200, json: () => Promise.resolve({})})
    expect(await apiGetRegistrationEnabled()).toBeNull()
  })

  it('resolves to null when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await apiGetRegistrationEnabled()).toBeNull()
  })
})

describe('apiGetOIDCConfig error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns error.message from JSON body on error response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () =>
          Promise.resolve({error: {message: 'OIDC provider misconfigured.'}}),
      })
    )

    const result = await apiGetOIDCConfig()
    expect(result.error).toBe('OIDC provider misconfigured.')
  })

  it('falls back to statusText on error response with non-JSON body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
    )

    const result = await apiGetOIDCConfig()
    expect(result.error).toBe('Bad Gateway')
  })

  it('surfaces JSON parse failure on ok response as an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
    )

    const result = await apiGetOIDCConfig()
    expect(result.error).toBeDefined()
  })
})

describe('apiOIDCLogin', () => {
  let target

  beforeEach(() => {
    target = null
    vi.stubGlobal('location', {
      get href() {
        return 'https://gramps.example.com/login'
      },
      set href(url) {
        target = new URL(url, 'https://gramps.example.com')
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends the tree a new account is created in (#1661)', async () => {
    await apiOIDCLogin('custom', 'tree-1')
    expect(target.pathname).toBe('/api/oidc/login/')
    expect(target.searchParams.get('provider')).toBe('custom')
    expect(target.searchParams.get('tree')).toBe('tree-1')
  })

  it('leaves the tree out when there is none', async () => {
    await apiOIDCLogin('custom')
    expect(target.searchParams.get('provider')).toBe('custom')
    expect(target.searchParams.has('tree')).toBe(false)
  })

  it('encodes the provider and tree', async () => {
    await apiOIDCLogin('a&b', 'x y')
    expect(target.searchParams.get('provider')).toBe('a&b')
    expect(target.searchParams.get('tree')).toBe('x y')
  })

  it('refuses a missing provider without navigating', async () => {
    const result = await apiOIDCLogin('', 'tree-1')
    expect(result.error).toBeDefined()
    expect(target).toBeNull()
  })
})

describe('updateTaskStatus cleanup behavior', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stops polling when shouldContinue becomes false', async () => {
    vi.useFakeTimers()
    let keepPolling = true
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: () =>
          Promise.resolve({state: 'PENDING', result_object: {progress: 0.25}}),
        headers: {get: () => null},
      })
    )

    const callback = vi.fn(() => {
      keepPolling = false
    })

    const promise = updateTaskStatus(
      {getValidAccessToken: vi.fn().mockResolvedValue('test-token')},
      'task-1',
      callback,
      1000,
      Infinity,
      () => keepPolling
    )

    await Promise.resolve()
    await vi.runAllTimersAsync()
    await promise

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('does not schedule another wait after a terminal task state', async () => {
    vi.useFakeTimers()
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: () => Promise.resolve({state: 'SUCCESS'}),
        headers: {get: () => null},
      })
    )

    await updateTaskStatus(
      {getValidAccessToken: vi.fn().mockResolvedValue('test-token')},
      'task-2',
      vi.fn(),
      1000
    )

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(timeoutSpy).not.toHaveBeenCalled()
  })
})

describe('Auth.signout', () => {
  // Minimal unsigned JWT: only the payload is ever decoded.
  const makeToken = claims => {
    const encode = obj =>
      btoa(JSON.stringify(obj))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')
    return `${encode({alg: 'HS256', typ: 'JWT'})}.${encode(claims)}.signature`
  }

  let events
  let calls

  const setUpLocation = () => {
    vi.stubGlobal('location', {
      origin: 'https://gramps.example.com',
      get href() {
        return 'https://gramps.example.com/'
      },
      set href(url) {
        calls.push(`navigate:${url}`)
      },
    })
  }

  const onLoggedOut = e => events.push(e)

  beforeEach(() => {
    events = []
    calls = []
    localStorage.setItem('id_token', 'the-id-token')
    window.addEventListener('user:loggedout', onLoggedOut)
    setUpLocation()
  })

  afterEach(() => {
    window.removeEventListener('user:loggedout', onLoggedOut)
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  const stubLogoutFetch = logoutUrl =>
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(url => {
        calls.push(`fetch:${url}`)
        return Promise.resolve({
          status: 200,
          ok: true,
          json: () => Promise.resolve({logout_url: logoutUrl}),
        })
      })
    )

  it('resolves the provider logout URL before announcing the logout', async () => {
    localStorage.setItem('access_token', makeToken({oidc_provider: 'custom'}))
    stubLogoutFetch('https://auth.example.com/end-session')

    const auth = new Auth()
    const signout = auth.signout()
    // The event must not fire while the logout URL request is still in flight:
    // it would send the app back through the OIDC login flow (#1325).
    expect(events).toHaveLength(0)
    await signout

    expect(calls[0]).toContain('/api/oidc/logout/')
    expect(calls[1]).toBe('navigate:https://auth.example.com/end-session')
    expect(events).toHaveLength(1)
    expect(events[0].detail.redirecting).toBe(true)
  })

  it('passes the id token and post-logout redirect URI to the backend', async () => {
    localStorage.setItem('access_token', makeToken({oidc_provider: 'custom'}))
    stubLogoutFetch('https://auth.example.com/end-session')

    await new Auth().signout()

    const [url] = fetch.mock.calls[0]
    expect(url).toContain('provider=custom')
    expect(url).toContain('id_token=the-id-token')
    expect(url).toContain(
      `post_logout_redirect_uri=${encodeURIComponent(
        'https://gramps.example.com'
      )}`
    )
  })

  it('falls back to the login view when the provider has no logout URL', async () => {
    localStorage.setItem('access_token', makeToken({oidc_provider: 'custom'}))
    stubLogoutFetch(null)

    await new Auth().signout()

    expect(calls.some(c => c.startsWith('navigate:'))).toBe(false)
    expect(events[0].detail.redirecting).toBe(false)
  })

  it('clears the stored tokens', async () => {
    localStorage.setItem('access_token', makeToken({oidc_provider: 'custom'}))
    localStorage.setItem('refresh_token', 'refresh')
    localStorage.setItem('access_token_expires', '123')
    stubLogoutFetch('https://auth.example.com/end-session')

    await new Auth().signout()

    expect(localStorage.getItem('access_token')).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('access_token_expires')).toBeNull()
    expect(localStorage.getItem('id_token')).toBeNull()
  })

  it('does not call the OIDC logout endpoint for a local account', async () => {
    localStorage.setItem('access_token', makeToken({sub: 'alice'}))
    stubLogoutFetch('https://auth.example.com/end-session')

    await new Auth().signout()

    expect(fetch).not.toHaveBeenCalled()
    expect(events[0].detail.redirecting).toBe(false)
  })
})

describe('isTreeMismatch', () => {
  it('is true when a pinned tab sees a token for a different tree', () => {
    expect(isTreeMismatch('tree-a', 'tree-b')).to.be.true
    expect(isTreeMismatch('tree-a', 'tree-a')).to.be.false
  })

  it('is true when a pinned tab sees a token that lost its tree claim', () => {
    expect(isTreeMismatch('tree-a', null)).to.be.true
    expect(isTreeMismatch('tree-a', undefined)).to.be.true
  })

  it('is false for an unpinned tab, regardless of the current tree', () => {
    expect(isTreeMismatch(null, 'tree-b')).to.be.false
    expect(isTreeMismatch(undefined, undefined)).to.be.false
  })
})

describe('per-tree settings', () => {
  afterEach(() => {
    localStorage.removeItem('access_token')
    localStorage.removeItem('grampsjs_settings_tree')
  })

  it("keeps other trees' settings when one tree saves a setting", () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    updateSettings({homePerson: 'I0001'}, true)
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-b', exp}))
    updateSettings({homePerson: 'I0002'}, true)

    expect(getSettings().homePerson).toBe('I0002')
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    expect(getSettings().homePerson).toBe('I0001')
  })
})

describe('Auth tree pinning', () => {
  afterEach(() => {
    localStorage.removeItem('access_token')
    localStorage.removeItem('refresh_token')
  })

  it('pins from the token it hands out and keeps that pin', async () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    const auth = new Auth()

    await auth.getValidAccessToken()

    expect(auth.tabTreeId).toBe('tree-a')
  })

  it('throws once the shared token moves to another tree', async () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    const auth = new Auth()
    await auth.getValidAccessToken()

    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-b', exp}))

    await expect(auth.getValidAccessToken()).rejects.toBeInstanceOf(
      TreeMismatchError
    )
    expect(auth.tabTreeId).toBe('tree-a')
  })

  // Distinct from a failed refresh: the token is valid, it just no longer
  // scopes the tab to the tree whose data is on screen.
  it('throws when a valid token drops the tree claim on a pinned tab', async () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    const auth = new Auth()
    await auth.getValidAccessToken()

    localStorage.setItem('access_token', makeFakeJwt({exp}))

    await expect(auth.getValidAccessToken()).rejects.toBeInstanceOf(
      TreeMismatchError
    )
    expect(auth.tabTreeId).toBe('tree-a')
  })

  it('does not pin from a token without a tree claim', async () => {
    localStorage.setItem('access_token', makeFakeJwt({exp}))
    const auth = new Auth()

    await auth.getValidAccessToken()

    expect(auth.tabTreeId).toBe(null)
  })

  // A failed refresh must surface as the auth error it is, never as a tree
  // change, and must not disturb an existing pin.
  it('reports a failed refresh as an auth error, keeping the pin', async () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    const auth = new Auth()
    await auth.getValidAccessToken()

    localStorage.removeItem('access_token')

    const error = await auth.getValidAccessToken().catch(e => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(TreeMismatchError)
    expect(auth.tabTreeId).toBe('tree-a')
  })

  it('repins after unpinning', async () => {
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-a', exp}))
    const auth = new Auth()
    await auth.getValidAccessToken()

    auth.unpinTree()
    localStorage.setItem('access_token', makeFakeJwt({tree: 'tree-b', exp}))
    await auth.getValidAccessToken()

    expect(auth.tabTreeId).toBe('tree-b')
  })
})

describe('tree mismatch aborts requests', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: () => Promise.resolve({}),
        headers: {get: () => null},
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const mismatchingAuth = () => ({
    getValidAccessToken: vi.fn().mockRejectedValue(new TreeMismatchError()),
  })

  // Ordinary auth failures are swallowed so the backend can answer with a 401.
  const failingAuth = () => ({
    getValidAccessToken: vi
      .fn()
      .mockRejectedValue(new Error('No refresh token')),
  })

  it('aborts a write on a mismatch', async () => {
    const result = await apiPutPostDelete(
      mismatchingAuth(),
      'POST',
      '/api/people/',
      {},
      {}
    )

    expect(fetch).not.toHaveBeenCalled()
    expect(result.error).to.be.a('string')
  })

  it('aborts a read on a mismatch', async () => {
    const result = await apiGet(mismatchingAuth(), '/api/people/')

    expect(fetch).not.toHaveBeenCalled()
    expect(result.error).to.be.a('string')
  })

  it('still sends a write when auth merely fails', async () => {
    await apiPutPostDelete(failingAuth(), 'POST', '/api/people/', {}, {})

    expect(fetch).toHaveBeenCalled()
  })

  it('still sends a read when auth merely fails', async () => {
    await apiGet(failingAuth(), '/api/people/')

    expect(fetch).toHaveBeenCalled()
  })
})

describe('apiPutPostDelete success statuses', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns the OCR transcript for a synchronous text response', async () => {
    const transcript = 'María García\nDiciembre de 1987\n'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(transcript, {
          status: 201,
          headers: {'Content-Type': 'text/html; charset=utf-8'},
        })
      )
    )

    const result = await apiPutPostDelete(
      undefined,
      'POST',
      '/api/media/example/ocr?lang=spa',
      undefined,
      {acceptTextResult: true, dbChanged: false, skipAuth: true}
    )

    expect(result.data).toBe(transcript)
  })

  it('returns the task reference for a queued OCR request', async () => {
    const queued = {task: {id: 't1', href: '/api/tasks/t1'}}
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(queued), {
          status: 202,
          headers: {'Content-Type': 'application/json'},
        })
      )
    )

    const result = await apiPutPostDelete(
      undefined,
      'POST',
      '/api/media/example/ocr?lang=spa',
      undefined,
      {acceptTextResult: true, dbChanged: false, skipAuth: true}
    )

    expect(result).toEqual(queued)
  })

  it('treats 204 No Content as success with empty data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 204,
        statusText: 'No Content',
        json: () => Promise.reject(new SyntaxError('Unexpected end of JSON')),
        headers: {get: () => null},
      })
    )

    const result = await apiPutPostDelete(
      undefined,
      'DELETE',
      '/api/users/-/access-tokens/sync/tokens/1/',
      undefined,
      {dbChanged: false, skipAuth: true}
    )

    expect(result).not.to.have.property('error')
    expect(result.data).to.deep.equal({})
  })
})

describe('apiPutPostDelete upload progress', () => {
  // An XMLHttpRequest that reports sending half the body, then the whole
  // body, and answers with `status` and `body`.
  const fakeXhr = (status, body) =>
    class {
      constructor() {
        this.listeners = {}
        this.upload = {
          addEventListener: (name, fn) => {
            this.uploadProgress = fn
          },
        }
        this.headers = {}
      }

      open(method, url) {
        Object.assign(this, {method, url})
      }

      setRequestHeader(name, value) {
        this.headers[name] = value
      }

      addEventListener(name, fn) {
        this.listeners[name] = fn
      }

      getResponseHeader() {
        return null
      }

      send() {
        this.uploadProgress({lengthComputable: true, loaded: 5, total: 10})
        this.uploadProgress({lengthComputable: true, loaded: 10, total: 10})
        Object.assign(this, {
          status,
          statusText: '',
          responseText: JSON.stringify(body),
        })
        this.listeners.load()
      }
    }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reports the progress and returns the response', async () => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubGlobal('XMLHttpRequest', fakeXhr(202, {task: {id: 't1'}}))
    const onUploadProgress = vi.fn()

    const result = await apiPutPostDelete(
      undefined,
      'POST',
      '/api/importers/ged/file',
      new Blob(['0 HEAD']),
      {isJson: false, dbChanged: false, skipAuth: true, onUploadProgress}
    )

    expect(fetch).not.toHaveBeenCalled()
    expect(onUploadProgress.mock.calls).toEqual([[0.5], [1]])
    expect(result).toEqual({task: {id: 't1'}})
  })

  it('retries the same keyed upload over XHR with the refreshed token', async () => {
    const oldToken = makeFakeJwt({exp, tree: 'tree-1'})
    const newToken = makeFakeJwt({exp, tree: 'tree-1', version: 1})
    localStorage.setItem('access_token', oldToken)
    localStorage.setItem('refresh_token', 'refresh')
    const first = fakeXhr(401, {message: 'Token has been revoked'})
    const second = fakeXhr(202, {task: {id: 't1'}})
    const upload = new Blob(['0 HEAD'])
    const sent = vi.fn()
    const xhr = vi.fn().mockImplementation(function () {
      const implementation = xhr.mock.calls.length === 1 ? first : second
      return new (class extends implementation {
        send(body) {
          sent(body, this.headers.Authorization)
          super.send()
        }
      })()
    })
    vi.stubGlobal('XMLHttpRequest', xhr)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        json: async () => ({access_token: newToken}),
      })
    )

    try {
      const result = await apiPutPostDelete(
        new Auth(),
        'POST',
        '/api/importers/ged/file',
        upload,
        {
          isJson: false,
          dbChanged: false,
          onUploadProgress: vi.fn(),
          headers: {'Idempotency-Key': 'synthetic-upload-key'},
        }
      )
      expect(result).toEqual({task: {id: 't1'}})
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/\/api\/token\/refresh\/$/),
        expect.anything()
      )
      expect(sent.mock.calls).toEqual([
        [upload, `Bearer ${oldToken}`],
        [upload, `Bearer ${newToken}`],
      ])
    } finally {
      localStorage.clear()
    }
  })

  it('reports errors like fetch', async () => {
    vi.stubGlobal('XMLHttpRequest', fakeXhr(413, {}))

    const result = await apiPutPostDelete(
      undefined,
      'POST',
      '/api/importers/ged/file',
      new Blob(['0 HEAD']),
      {
        isJson: false,
        dbChanged: false,
        skipAuth: true,
        onUploadProgress: () => {},
      }
    )

    expect(result.error).toBe('Error 413')
    expect(result.errorDetail.status).toBe(413)
  })
})
