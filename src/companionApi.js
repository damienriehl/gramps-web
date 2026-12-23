import {
  captureTabSession,
  retryRateLimited,
  sendWithAuthRetry,
  SessionExpiredError,
  TreeMismatchError,
} from './api.js'
import {combineAbortSignals} from './abortSignals.js'

// The companion is served on the frontend origin and uses the app's current
// access token, including the Auth instance's refresh and tree checks.
export class CompanionError extends Error {
  constructor(
    status,
    {error, message, item, disagreement, placement, field, retryRequired} = {}
  ) {
    super(message ?? error?.message)
    this.status = status
    this.code = typeof error === 'string' ? error : error?.type
    this.item = item
    this.disagreement = disagreement
    this.placement = placement
    this.field = field
    this.retryRequired = retryRequired
  }
}

export async function companionRequest(
  auth,
  path,
  {method = 'GET', body, idempotencyKey, signal} = {}
) {
  if (!auth) throw new CompanionError(401)
  try {
    return await request(path, method, body, auth, idempotencyKey, signal)
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      throw new CompanionError(401, {message: error.message})
    }
    if (error instanceof TreeMismatchError) throw new CompanionError(401)
    throw error
  }
}

export function inspectInvitation(token, options) {
  return requestInvitation('inspect', {token}, options)
}

export function redeemInvitation(token, isMe, password, options) {
  return requestInvitation(
    'redeem',
    {token, is_me: isMe, ...(isMe ? {password} : {})},
    options
  )
}

async function requestInvitation(action, body, options = {}) {
  const session = captureTabSession()
  const {signal, cleanup} = combineAbortSignals(session.signal, options.signal)
  const json = JSON.stringify(body)
  try {
    const response = await retryRateLimited(
      () => {
        session.check()
        return fetch(`/companion/api/invitations/${action}`, {
          method: 'POST',
          signal,
          headers: {'Content-Type': 'application/json'},
          body: json,
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
      },
      {signal, onRetry: options.onRetry}
    )
    const data = await response.json().catch(() => null)
    signal?.throwIfAborted()
    session.check()
    if (!response.ok || !data) {
      throw new CompanionError(response.status, data ?? undefined)
    }
    return data
  } finally {
    cleanup?.()
  }
}

async function request(path, method, body, auth, idempotencyKey, pageSignal) {
  const json = JSON.stringify(body)
  const session = auth?.session
  const {signal, cleanup} = combineAbortSignals(session?.signal, pageSignal)
  try {
    signal?.throwIfAborted()
    const {response, retryRequired} = await sendWithAuthRetry(
      auth,
      async accessToken => {
        signal?.throwIfAborted()
        if (auth && !accessToken) throw new CompanionError(401)
        const response = await fetch(`/companion/api${path}`, {
          method,
          signal,
          headers: {
            ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
            ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
            ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}),
          },
          body: json,
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
        signal?.throwIfAborted()
        return response
      },
      {session, replay401: method === 'GET' || Boolean(idempotencyKey)}
    )
    const data =
      response.status === 204 ? null : await response.json().catch(() => null)
    signal?.throwIfAborted()
    auth?.assertSession?.(session)
    if (!response.ok || (!data && response.status !== 204)) {
      throw new CompanionError(response.status, {...data, retryRequired})
    }
    return data
  } finally {
    cleanup?.()
  }
}

export const companionItemPath = id => `/items/${encodeURIComponent(id)}`

const actionRoutes = {
  take_back: 'take-back',
  add_detail: 'detail',
  undo: 'reverse',
}
const revisionActions = new Set(['agree', 'take_back', 'accept', 'reject'])

export function companionAction(auth, item, action, fields) {
  const route = actionRoutes[action] ?? action
  const body = revisionActions.has(action)
    ? {...fields, revision: item.revision}
    : fields
  return companionRequest(auth, `${companionItemPath(item.id)}/${route}`, {
    method: 'POST',
    body,
  })
}
