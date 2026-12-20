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
  {method = 'GET', body, isCurrent} = {}
) {
  let token
  try {
    token = await auth.getValidAccessToken()
  } catch {
    throw new CompanionError(401)
  }
  if (!token || (isCurrent && !isCurrent())) throw new CompanionError(401)

  return request(path, method, body, {Authorization: `Bearer ${token}`})
}

export function inspectInvitation(token) {
  return request('/invitations/inspect', 'POST', {token}, {})
}

export function redeemInvitation(token, isMe, password) {
  return request(
    '/invitations/redeem',
    'POST',
    {token, is_me: isMe, ...(isMe ? {password} : {})},
    {}
  )
}

export function inspectJoin(mode, token) {
  const path = mode === 'verify' ? '/join/verify/inspect' : '/join/inspect'
  return request(path, 'POST', {token}, {}, 'omit')
}

export function requestJoin(token, fields) {
  return request('/join/request', 'POST', {token, ...fields}, {}, 'omit')
}

export function redeemJoin(token, password) {
  return request('/join/verify/redeem', 'POST', {token, password}, {}, 'omit')
}

async function request(path, method, body, headers, credentials) {
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`/companion/api${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    credentials,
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
