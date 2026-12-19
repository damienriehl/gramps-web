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
  let token
  try {
    token = await auth.getValidAccessToken()
  } catch {
    throw new CompanionError(401)
  }
  if (!token) throw new CompanionError(401)

  const headers = {Authorization: `Bearer ${token}`}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`/companion/api${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    cache: 'no-store',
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
