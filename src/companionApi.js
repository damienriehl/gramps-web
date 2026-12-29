import {
  captureTabSession,
  readingRefusal,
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
    {
      error,
      code,
      namesakes,
      message,
      item,
      disagreement,
      placement,
      field,
      role,
      retryRequired,
      account,
    } = {}
  ) {
    super(message ?? error?.message)
    this.status = status
    this.code =
      code ?? error?.code ?? (typeof error === 'string' ? error : error?.type)
    this.namesakes = namesakes
    this.item = item
    this.account = account
    this.disagreement = disagreement
    this.placement = placement
    this.field = field
    this.role = role
    this.retryRequired = retryRequired
  }
}

export async function companionRequest(
  auth,
  path,
  {method = 'GET', body, idempotencyKey, signal, finishInFlight} = {}
) {
  if (!auth) throw new CompanionError(401)
  try {
    return await request(path, method, body, auth, {
      idempotencyKey,
      pageSignal: signal,
      finishInFlight,
    })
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

function requestInvitation(action, body, options = {}) {
  return requestWithLink(`/invitations/${action}`, body, options)
}

export function inspectJoin(mode, token, options) {
  const path = {
    verify: '/join/verify/inspect',
    answer: '/join/answer/inspect',
  }[mode]
  return requestWithLink(
    path ?? '/join/inspect',
    {token},
    {...options, once: true}
  )
}

export function requestJoin(token, fields, options) {
  return requestWithLink(
    '/join/request',
    {token, ...fields},
    {...options, once: true}
  )
}

export function answerJoinQuestion(token, answer, options) {
  return requestWithLink(
    '/join/answer',
    {token, answer},
    {...options, once: true}
  )
}

// With a choice, the caller opens the invitation of that person. The choice
// 'none' makes an account for somebody else at the same mailbox.
export function redeemJoin(token, password, options, {choice, name} = {}) {
  return requestWithLink(
    '/join/verify/redeem',
    {token, password, ...(choice && {choice}), ...(name && {name})},
    {...options, once: true}
  )
}

// Several people at one mailbox can have the same password. Name them, but only
// to somebody who knows it. Without an answer, the caller shows its old message.
export async function peopleWithPassword(username, password) {
  try {
    const {people} = await requestWithLink(
      '/join/who',
      {username, password},
      {once: true, signal: AbortSignal.timeout(20000)}
    )
    return people.filter(person => person?.username)
  } catch {
    return []
  }
}

// Ask whether a reviewer still has to confirm the holder of this password.
// Any refusal or outage reads as no, so the caller shows its usual message.
// Answers 'soon' while the family link lets relatives in without a reviewer.
export async function isWaitingSignUp(username, password) {
  try {
    const result = await requestWithLink(
      '/join/waiting',
      {username, password},
      {once: true, signal: AbortSignal.timeout(15000)}
    )
    return result?.waiting === true && (result.soon === true ? 'soon' : true)
  } catch {
    return false
  }
}

// These requests carry no access token.
// Sign-up limits last for hours, so `once` reports a 429 instead of waiting.
async function requestWithLink(path, body, options = {}) {
  const session = captureTabSession()
  const {signal, cleanup} = combineAbortSignals(session.signal, options.signal)
  const json = JSON.stringify(body)
  try {
    const send = () => {
      session.check()
      return fetch(`/companion/api${path}`, {
        method: 'POST',
        signal,
        headers: {'Content-Type': 'application/json'},
        body: json,
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        ...(options.once ? {credentials: 'omit'} : {}),
      })
    }
    const response = options.once
      ? await send()
      : await retryRateLimited(send, {signal, onRetry: options.onRetry})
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

async function request(
  path,
  method,
  body,
  auth,
  {idempotencyKey, pageSignal, finishInFlight}
) {
  const json = JSON.stringify(body)
  const session = auth?.session
  const {signal, cleanup} = combineAbortSignals(session?.signal, pageSignal)
  // A tree write already sent can finish after navigation. Still check the
  // page signal before each fetch, including an authentication retry.
  const requestSignal = finishInFlight ? session?.signal : signal
  try {
    signal?.throwIfAborted()
    const {response, retryRequired, generation} = await sendWithAuthRetry(
      auth,
      async accessToken => {
        signal?.throwIfAborted()
        if (auth && !accessToken) throw new CompanionError(401)
        const response = await fetch(`/companion/api${path}`, {
          method,
          signal: requestSignal,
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
        requestSignal?.throwIfAborted()
        return response
      },
      {
        session,
        replay401: method === 'GET' || Boolean(idempotencyKey),
        allowBlocked: path === '/me/identity' || path === '/me/confirmations',
      }
    )
    const data =
      response.status === 204 ? null : await response.json().catch(() => null)
    requestSignal?.throwIfAborted()
    auth?.assertSession?.(session)
    if (!response.ok || (!data && response.status !== 204)) {
      readingRefusal(auth, response, data, generation)
      throw new CompanionError(response.status, {
        ...data,
        retryRequired,
      })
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
const revisionActions = new Set([
  'agree',
  'take_back',
  'accept',
  'reject',
  'close',
])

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
