import {
  captureTabSession,
  readingRefusal,
  retryRateLimited,
  sendWithAuthRetry,
  SessionExpiredError,
  tokenClaims,
  TreeMismatchError,
} from './api.js'
import {combineAbortSignals} from './abortSignals.js'
import {canReadOpenQuestions} from './routing.js'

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
      down,
      handle,
      crop,
    } = {}
  ) {
    super(message ?? error?.message)
    this.status = status
    this.code =
      code ?? error?.code ?? (typeof error === 'string' ? error : error?.type)
    this.namesakes = namesakes
    this.item = item
    this.account = account
    this.down = down
    this.handle = handle
    this.crop = crop
    this.disagreement = disagreement
    this.placement = placement
    this.field = field
    this.role = role
    this.retryRequired = retryRequired
  }
}

const unsupportedPhotos = new WeakSet()

export function photosUnsupported(auth) {
  return Boolean(auth && unsupportedPhotos.has(auth.session ?? auth))
}

export async function companionRequest(
  auth,
  path,
  {method = 'GET', body, idempotencyKey, signal, etag, finishInFlight} = {}
) {
  if (!auth) throw new CompanionError(401)
  const session = auth.session ?? auth
  if (path.startsWith('/photos') && photosUnsupported(auth))
    throw new CompanionError(404)
  try {
    return await request(path, method, body, auth, {
      idempotencyKey,
      pageSignal: signal,
      etag,
      finishInFlight,
    })
  } catch (error) {
    // A person, media handle, or upload receipt can be missing on its own.
    if (
      error.status === 404 &&
      (path === '/photos/hidden' || path === '/photos/recent')
    )
      unsupportedPhotos.add(session)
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
  {idempotencyKey, pageSignal, etag, finishInFlight}
) {
  const binary = body instanceof Blob
  const payload = binary ? body : JSON.stringify(body)
  const session = auth?.session
  const {signal, cleanup} = combineAbortSignals(session?.signal, pageSignal)
  // A tree write already sent can finish after navigation. Still check the
  // page signal before each fetch, including an authentication retry.
  const requestSignal = finishInFlight ? session?.signal : signal
  let deadline
  try {
    signal?.throwIfAborted()
    const {response, retryRequired, generation} = await sendWithAuthRetry(
      auth,
      async accessToken => {
        signal?.throwIfAborted()
        if (path.startsWith('/photos') && photosUnsupported(auth))
          throw new CompanionError(404)
        if (auth && !accessToken) throw new CompanionError(401)
        if (/^\/questions(?:[/?]|$)/.test(path)) {
          // A refresh may change the role before the page receives appState.
          const claims = tokenClaims(accessToken)
          const editor = /^\/questions\/[^/]+\/(answers|close|reopen)$/.test(
            path
          )
          if (
            !canReadOpenQuestions(claims) ||
            (editor && !claims.permissions.includes('EditObject'))
          ) {
            throw new CompanionError(403)
          }
        }
        if (
          (path.startsWith('/photos?') && binary) ||
          path.startsWith('/photos/uploads/')
        ) {
          deadline?.cleanup?.()
          deadline = combineAbortSignals(
            requestSignal,
            AbortSignal.timeout(600000)
          )
        }
        const fetchSignal = deadline?.signal ?? requestSignal
        const response = await fetch(`/companion/api${path}`, {
          method,
          signal: fetchSignal,
          headers: {
            ...(body !== undefined && {
              'Content-Type': binary
                ? body.type || 'application/octet-stream'
                : 'application/json',
            }),
            ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
            ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}),
            ...(etag && {'If-None-Match': etag}),
          },
          body: payload,
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
        fetchSignal?.throwIfAborted()
        return response
      },
      {
        session,
        replay401: method === 'GET' || Boolean(idempotencyKey) || binary,
        allowBlocked: path === '/me/identity' || path === '/me/confirmations',
      }
    )
    if (response.status === 304 && path === '/photos/hidden') return null
    const data =
      response.status === 204 ? null : await response.json().catch(() => null)
    const responseSignal = deadline?.signal ?? requestSignal
    responseSignal?.throwIfAborted()
    auth?.assertSession?.(session)
    if (!response.ok || (!data && response.status !== 204)) {
      readingRefusal(auth, response, data, generation)
      throw new CompanionError(response.status, {
        ...data,
        retryRequired,
      })
    }
    if (path === '/photos/hidden')
      return {...data, etag: response.headers.get('ETag')}
    return data
  } finally {
    deadline?.cleanup?.()
    cleanup?.()
  }
}

// The upload ID belongs to the file, not the attempt. A browser supplies
// Content-Length for the Blob. Only a 410 asks for the bytes again.
export async function uploadPhoto(
  auth,
  person,
  file,
  uploadId,
  signal,
  checkFirst = false
) {
  const params = new URLSearchParams({person, upload_id: uploadId, main: '0'})
  const send = () =>
    companionRequest(auth, `/photos?${params}`, {
      method: 'POST',
      body: file,
      signal,
    })
  const check = () =>
    companionRequest(auth, `/photos/uploads/${uploadId}`, {signal})
  let result = checkFirst ? {state: 'processing'} : await send()
  let resent = false
  while (result.state === 'processing') {
    signal?.throwIfAborted()
    if (!checkFirst) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      result = await check()
    } catch (error) {
      const missing = checkFirst && error.status === 404
      if (
        resent ||
        (!missing && (error.status !== 410 || error.code !== 'send_again'))
      )
        throw error
      if (!file) throw new CompanionError(410, {code: 'send_again'})
      resent = true
      // eslint-disable-next-line no-await-in-loop
      result = await send()
    }
    checkFirst = false
  }
  if (
    !result?.id ||
    !Array.isArray(result.people) ||
    !Array.isArray(result.actions)
  )
    throw new CompanionError(502)
  return result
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
