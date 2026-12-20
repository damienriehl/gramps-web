import {
  sendWithAuthRetry,
  SessionExpiredError,
  TreeMismatchError,
} from './api.js'

// The companion is served on the frontend origin and uses the app's current
// access token, including the Auth instance's refresh and tree checks.
export class CompanionError extends Error {
  constructor(status, {error, message, item, field} = {}) {
    super(message)
    this.status = status
    this.code = error
    this.item = item
    this.field = field
  }
}

export async function companionRequest(
  auth,
  path,
  {method = 'GET', body} = {}
) {
  if (!auth) throw new CompanionError(401)
  try {
    return await request(path, method, body, auth)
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

async function request(path, method, body, auth) {
  const json = JSON.stringify(body)
  const response = await sendWithAuthRetry(auth, accessToken => {
    if (auth && !accessToken) throw new CompanionError(401)
    return fetch(`/companion/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
        ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
      },
      body: json,
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    throw new CompanionError(response.status, data ?? {})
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
