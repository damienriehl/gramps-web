import {describe, it, expect, afterEach, vi} from 'vitest'
import {
  appStateUpdatePermissions,
  getInitialAppState,
  isTaskActive,
} from '../../src/appState.js'
import {fetchCurrentUser, fetchLinkedPerson} from '../../src/userPersonLink.js'
import {companionRequest} from '../../src/companionApi.js'

// Minimal fake JWT with known permissions claims.
// jwtDecode only base64-decodes the payload — no signature verification needed.
function makeFakeJwt(claims) {
  const header = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'}))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
  const payload = btoa(JSON.stringify(claims))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
  return `${header}.${payload}.fakesignature`
}

const BASE_STATE = {permissions: {}}

describe('appStateUpdatePermissions', () => {
  afterEach(() => {
    localStorage.removeItem('access_token')
  })

  it('sets canAdd when AddObject permission is present', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['AddObject'], exp: 9999999999})
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canAdd).to.be.true
    expect(result.permissions.canEdit).to.be.false
  })

  it('sets canEdit when EditObject permission is present', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['EditObject'], exp: 9999999999})
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canEdit).to.be.true
  })

  it('sets canViewOtherTree when ViewOtherTree permission is present', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['ViewOtherTree'], exp: 9999999999})
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canViewOtherTree).to.be.true
  })

  it('sets canManageBackups when ManageBackups permission is present', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['ManageBackups'], exp: 9999999999})
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canManageBackups).to.be.true
    expect(result.permissions.canEditTree).to.be.false
  })

  it('sets canMergeUsers only with both other-tree user permissions', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['EditOtherTreeUser'], exp: 9999999999})
    )
    expect(appStateUpdatePermissions(BASE_STATE).permissions.canMergeUsers).to
      .be.false
    localStorage.setItem(
      'access_token',
      makeFakeJwt({
        permissions: ['EditOtherTreeUser', 'DeleteOtherTreeUser'],
        exp: 9999999999,
      })
    )
    expect(appStateUpdatePermissions(BASE_STATE).permissions.canMergeUsers).to
      .be.true
  })

  it('does not set canViewOtherTree for an owner-level token', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({
        permissions: ['AddObject', 'EditObject', 'EditOtherUser'],
        exp: 9999999999,
      })
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canViewOtherTree).to.be.false
  })

  it('sets all permissions for owner-level token', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({
        permissions: [
          'AddObject',
          'EditObject',
          'ViewPrivate',
          'EditOtherUser',
          'ImportFile',
          'UseChat',
          'UpgradeSchema',
        ],
        exp: 9999999999,
      })
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canAdd).to.be.true
    expect(result.permissions.canEdit).to.be.true
    expect(result.permissions.canViewPrivate).to.be.true
    expect(result.permissions.canManageUsers).to.be.true
    expect(result.permissions.canImport).to.be.true
    expect(result.permissions.canUseChat).to.be.true
    expect(result.permissions.canUpgradeTree).to.be.true
  })

  it('sets no permissions when token has empty permissions', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: [], exp: 9999999999})
    )
    const result = appStateUpdatePermissions(BASE_STATE)
    expect(result.permissions.canAdd).to.be.false
    expect(result.permissions.canEdit).to.be.false
    expect(result.permissions.canViewPrivate).to.be.false
    expect(result.permissions.canManageUsers).to.be.false
    expect(result.permissions.canImport).to.be.false
    expect(result.permissions.canUseChat).to.be.false
    expect(result.permissions.canUpgradeTree).to.be.false
  })

  it('does not mutate the original appState', () => {
    localStorage.setItem(
      'access_token',
      makeFakeJwt({permissions: ['AddObject'], exp: 9999999999})
    )
    appStateUpdatePermissions(BASE_STATE)
    expect(BASE_STATE.permissions).to.deep.equal({})
  })
})

describe('isTaskActive', () => {
  it('uses the status field when present', () => {
    expect(isTaskActive({status: 'queued', state: 'PENDING'})).to.be.true
    expect(isTaskActive({status: 'running', state: 'PROGRESS'})).to.be.true
    expect(isTaskActive({status: 'lost', state: 'FAILURE'})).to.be.false
    expect(isTaskActive({status: 'unknown', state: 'PENDING'})).to.be.false
  })

  it('falls back to the Celery state without a status field', () => {
    expect(isTaskActive({state: 'STARTED'})).to.be.true
    expect(isTaskActive({state: 'SUCCESS'})).to.be.false
  })
})

describe('appState.apiGet progress counter', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function countCounterEvents(options) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: () => Promise.resolve({}),
        headers: {get: () => null},
      })
    )
    const events = []
    const listener = e => events.push(e.detail.activeGet)
    window.addEventListener('requests:changed', listener)
    try {
      await getInitialAppState().apiGet('/api/metadata/', options)
    } finally {
      window.removeEventListener('requests:changed', listener)
    }
    return events
  }

  it('counts a normal request', async () => {
    expect(await countCounterEvents()).to.deep.equal([1, 0])
  })

  it('skips the counter for a background request', async () => {
    expect(await countCounterEvents({background: true})).to.deep.equal([])
  })
})

function signedInState() {
  const state = getInitialAppState()
  vi.spyOn(state.auth, 'accessToken', 'get').mockReturnValue('fixture')
  vi.spyOn(state.auth, 'getValidAccessToken').mockResolvedValue('fixture')
  return state
}

it('shares the current user between the greeting and the linked person lookup', async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({full_name: 'Linden Pine', person_handle: null})
      )
  )
  vi.stubGlobal('fetch', fetch)
  try {
    const state = signedInState()
    const [user, linked] = await Promise.all([
      fetchCurrentUser(state),
      fetchLinkedPerson(state),
    ])
    expect(user.data.full_name).toBe('Linden Pine')
    expect(linked).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    state.clearCurrentUser()
    await fetchCurrentUser(state)
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([true, false])(
  'invalidates profiles after an account write with dbChanged set to %s',
  async dbChanged => {
    let name = 'Fixture Before'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, options) => {
        if (options.method === 'PUT') name = JSON.parse(options.body).full_name
        return new Response(JSON.stringify({full_name: name}))
      })
    )
    let reload
    const listener = () => {
      reload = Promise.all([
        fetchCurrentUser(state),
        state.getCompanionProfile(),
      ])
    }
    const state = signedInState()
    window.addEventListener('db:changed', listener)
    try {
      await expect(fetchCurrentUser(state)).resolves.toMatchObject({
        data: {full_name: 'Fixture Before'},
      })
      await expect(state.getCompanionProfile()).resolves.toMatchObject({
        full_name: 'Fixture Before',
      })
      await state.apiPut(
        '/api/users/-/',
        {full_name: 'Fixture After'},
        {dbChanged}
      )
      if (dbChanged) {
        await expect(reload).resolves.toMatchObject([
          {data: {full_name: 'Fixture After'}},
          {full_name: 'Fixture After'},
        ])
      } else {
        expect(reload).toBeUndefined()
      }
      await expect(fetchCurrentUser(state)).resolves.toMatchObject({
        data: {full_name: 'Fixture After'},
      })
      await expect(state.getCompanionProfile()).resolves.toMatchObject({
        full_name: 'Fixture After',
      })
    } finally {
      window.removeEventListener('db:changed', listener)
      vi.unstubAllGlobals()
    }
  }
)

it('can read an administrator’s new link or unlink after the initial user lookup', async () => {
  let handle = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({person_handle: handle})))
  )
  try {
    const state = signedInState()
    await fetchCurrentUser(state)
    handle = 'fixture-person'
    await expect(fetchCurrentUser(state, true)).resolves.toMatchObject({
      data: {person_handle: handle},
    })
    handle = null
    await expect(fetchCurrentUser(state, true)).resolves.toMatchObject({
      data: {person_handle: null},
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

it('drops the companion profile when an identity claim changes', async () => {
  let linked = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, options) => {
      if (options.method === 'POST') linked = true
      return new Response(JSON.stringify({verified_link: linked}))
    })
  )
  try {
    const state = signedInState()
    await expect(state.getCompanionProfile()).resolves.toMatchObject({
      verified_link: false,
    })
    await companionRequest(state.auth, '/me/identity/claim', {method: 'POST'})
    await expect(state.getCompanionProfile()).resolves.toMatchObject({
      verified_link: true,
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  ['account', state => fetchCurrentUser(state)],
  ['companion', state => state.getCompanionProfile()],
])(
  'shares a fresh %s profile for at most five seconds',
  async (_kind, read) => {
    const fetch = vi.fn(async () => Response.json({full_name: 'Linden Pine'}))
    vi.stubGlobal('fetch', fetch)
    vi.useFakeTimers()
    try {
      const state = signedInState()
      await Promise.all([read(state), read(state)])
      expect(fetch).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(4999)
      await read(state)
      expect(fetch).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      await read(state)
      expect(fetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  }
)

it('does not keep late profile responses after an account write', async () => {
  const pending = []
  let written = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, {method}) => {
      if (method === 'PUT') written = true
      if (written) return Response.json({full_name: 'Reed Pine'})
      return new Promise(resolve => pending.push(resolve))
    })
  )
  try {
    const state = signedInState()
    const original = Promise.all([
      fetchCurrentUser(state),
      state.getCompanionProfile(),
    ])
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    await state.apiPut('/api/users/-/', {full_name: 'Reed Pine'})
    expect((await fetchCurrentUser(state)).data.full_name).toBe('Reed Pine')
    expect((await state.getCompanionProfile()).full_name).toBe('Reed Pine')
    pending.forEach(resolve =>
      resolve(Response.json({full_name: 'Linden Pine'}))
    )
    await original
    expect((await fetchCurrentUser(state)).data.full_name).toBe('Reed Pine')
    expect((await state.getCompanionProfile()).full_name).toBe('Reed Pine')
  } finally {
    vi.unstubAllGlobals()
  }
})
