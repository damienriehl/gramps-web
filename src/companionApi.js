import {
  captureTabSession,
  sendWithAuthRetry,
  SessionExpiredError,
  TreeMismatchError,
} from './api.js'

// The companion is served on the frontend origin and uses the app's current
// access token, including the Auth instance's refresh and tree checks.
export class CompanionError extends Error {
  constructor(
    status,
    {error, message, item, disagreement, placement, field, retryRequired} = {}
  ) {
    super(message)
    this.status = status
    this.code = error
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
  {method = 'GET', body, idempotencyKey} = {}
) {
  if (!auth) throw new CompanionError(401)
  try {
    return await request(path, method, body, auth, idempotencyKey)
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      throw new CompanionError(401, {message: error.message})
    }
    if (error instanceof TreeMismatchError) throw new CompanionError(401)
    throw error
  }
}

export function inspectInvitation(token) {
  return request('/invitations/inspect', 'POST', {token})
}

export function redeemInvitation(token, isMe, password) {
  return request('/invitations/redeem', 'POST', {
    token,
    is_me: isMe,
    ...(isMe ? {password} : {}),
  })
}

async function request(path, method, body, auth, idempotencyKey) {
  const json = JSON.stringify(body)
  const session = auth?.session
  const anonymous = auth ? null : captureTabSession()
  anonymous?.check()
  const {response, retryRequired} = await sendWithAuthRetry(
    auth,
    (accessToken, signal) => {
      if (auth && !accessToken) throw new CompanionError(401)
      return fetch(`/companion/api${path}`, {
        method,
        signal: signal ?? anonymous?.signal,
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
    },
    {session, replay401: method === 'GET' || Boolean(idempotencyKey)}
  )
  const data =
    response.status === 204 ? null : await response.json().catch(() => null)
  auth?.assertSession?.(session)
  anonymous?.check()
  if (!response.ok || (!data && response.status !== 204)) {
    throw new CompanionError(response.status, {...data, retryRequired})
  }
  return data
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
