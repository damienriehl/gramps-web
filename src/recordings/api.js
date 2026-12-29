// The recordings service is a separate program behind the site's own address.
// While it does not answer, or says that it is off, the site shows nothing of it.
import {jwtDecode} from 'jwt-decode'
import {combineAbortSignals} from '../abortSignals.js'
import {readingRefusal, sendWithAuthRetry, SessionExpiredError} from '../api.js'
import {markStoryRevision, nextStoryRevision} from './storyTranscriptState.js'

// The only place that names the service's address
export const RECORDINGS_API = '/recordings/api'
const CONFIG_PATIENCE = 2000
// The record page and the Stories page are about recordings, so they wait for a slow line.
export const LONG_PATIENCE = 10000

export class RecordingsError extends Error {
  constructor(status, {error, message} = {}) {
    super(typeof message === 'string' ? message : `Recordings: ${status}`)
    this.status = status
    this.code = error?.type ?? error
    // Words from the service that a person can read
    this.words = typeof message === 'string' ? message : error?.message ?? ''
  }
}

// An iPad says that it is a Mac, and only the page can tell.
const isDisguisedIpad = ({userAgent = '', maxTouchPoints = 0} = {}) =>
  /Macintosh/.test(userAgent) && maxTouchPoints > 1

const headersFor = (token, body, idempotencyKey) => ({
  ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
  ...(token ? {Authorization: `Bearer ${token}`} : {}),
  ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}),
  ...(isDisguisedIpad(globalThis.navigator)
    ? {'Recordings-Device': 'touch'}
    : {}),
})

async function readAnswer(response, auth, session, generation) {
  const data =
    response.status === 204 ? {} : await response.json().catch(() => null)
  if (auth?.session !== session) throw new SessionExpiredError()
  auth?.assertSession?.(session)
  if (!response.ok || !data) {
    readingRefusal(auth, response, data, generation)
    throw new RecordingsError(response.status, data ?? undefined)
  }
  return data
}

const accountOf = token => {
  try {
    return jwtDecode(token).sub
  } catch {
    return undefined
  }
}

// The service still accepts the steps that put a take on the server.
const uploadPath =
  /^\/stories(?:$|\/[^/]+\/(?:finish|takes(?:\/[^/]+\/(?:end|parts(?:\/\d+\/done)?))?))$/

function onlyExclusions(body) {
  const out = body?.left_out
  return (
    Object.keys(body ?? {}).length === 1 &&
    out &&
    !Array.isArray(out) &&
    Object.keys(out).length > 0 &&
    Object.entries(out).every(
      ([index, value]) => /^\d{1,3}$/.test(index) && value === true
    )
  )
}

// With `account`, nothing leaves under anybody else's name, whoever has signed
// in on this device meanwhile.
export async function recordingsRequest(
  auth,
  path,
  {
    method = 'GET',
    body,
    idempotencyKey,
    signal,
    timeout = 20000,
    account,
    onSend,
  } = {}
) {
  // A response can arrive after a transcript change, including after a retry.
  const revision = nextStoryRevision()
  const session = auth?.session
  const page = combineAbortSignals(session?.signal, signal)
  const all = combineAbortSignals(page.signal, AbortSignal.timeout(timeout))
  try {
    const {response, generation} = await sendWithAuthRetry(
      auth,
      token => {
        if (account && accountOf(token) !== account)
          throw new SessionExpiredError()
        onSend?.()
        return fetch(`${RECORDINGS_API}${path}`, {
          method,
          signal: all.signal,
          headers: headersFor(token, body, idempotencyKey),
          body: JSON.stringify(body),
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
      },
      {
        session,
        allowBlocked:
          (method === 'POST' && uploadPath.test(path)) ||
          (method === 'PATCH' &&
            /^\/stories\/[^/]+$/.test(path) &&
            onlyExclusions(body)),
      }
    )
    const answer = await readAnswer(response, auth, session, generation)
    const route = path.split('?')[0]
    if (route === '/stories' || route === '/stories/search') {
      const stories = Array.isArray(answer) ? answer : answer.stories
      if (Array.isArray(stories))
        for (const story of stories) markStoryRevision(story, revision)
    }
    if (route.startsWith('/stories') && (answer.story || answer.id))
      markStoryRevision(answer.story ?? answer, revision)
    return answer
  } finally {
    all.cleanup?.()
    page.cleanup?.()
  }
}

// Keep definitive answers for the session and provisional ones for the visit.
const configs = new Map()
let path
let visit = 0
export function recordingsVisit(next = globalThis.location?.pathname) {
  if (next !== path) {
    path = next
    visit += 1
  }
  return visit
}

export async function recordingsConfig(
  auth,
  {patience = CONFIG_PATIENCE, again = false, fresh = false, onError} = {}
) {
  const account = auth?.claims?.sub
  if (!account) return null
  const session = auth.session
  const page = recordingsVisit()
  const waitForAnswer = patience >= LONG_PATIENCE
  let entry = configs.get(account)
  if (entry?.session !== session) entry = undefined
  if (
    !entry ||
    (fresh && entry.provisional !== undefined) ||
    (entry.provisional && (again || entry.page !== page))
  ) {
    entry = {session, seen: entry?.seen}
    configs.set(account, entry)
    entry.answer = askConfig(auth, entry)
  }
  entry.page = page
  if (!again && !waitForAnswer && entry.missedOn === page) return null
  const answer = waitForAnswer
    ? await entry.answer
    : await within(patience, entry.answer).catch(() => undefined)
  if (
    auth.session !== session ||
    session?.signal?.aborted ||
    auth.claims?.sub !== account
  )
    return null
  if (answer !== undefined) {
    if (again || waitForAnswer) entry.missedOn = undefined
    if (entry.error) onError?.(entry.error)
    return answer
  }
  entry.missedOn = page
  return null
}

export function isConfigLost(auth, {quiet404 = false} = {}) {
  const entry = configs.get(auth?.claims?.sub)
  return Boolean(
    entry?.lost &&
      entry.session === auth.session &&
      !(quiet404 && entry.missing)
  )
}

export const forgetRecordingsConfig = () => configs.clear()

async function within(ms, promise) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(reject, ms, new Error('timeout'))
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function askConfig(auth, entry) {
  try {
    const answer = await within(LONG_PATIENCE, fetchConfig(auth, entry))
    const {enabled, retry} = answer
    const known = typeof enabled === 'boolean'
    entry.seen ||= known
    entry.provisional = !known || retry === true
    entry.lost = enabled !== true && entry.provisional
    return enabled === true ? {features: {}, ...answer} : null
  } catch (error) {
    entry.error = error
    entry.provisional = true
    entry.lost = true
    // A server with no recordings service also answers 404.
    entry.missing = error?.status === 404 && !entry.seen
    return null
  }
}

async function fetchConfig(auth, entry) {
  const session = auth.session
  const generation = auth.readingGeneration
  const token = auth.getValidAccessToken
    ? await auth.getValidAccessToken()
    : auth.accessToken
  auth.assertSession?.(session)
  if (entry.lost) return null
  const response = await fetch(`${RECORDINGS_API}/config`, {
    headers: headersFor(token),
    signal: AbortSignal.timeout(LONG_PATIENCE),
    redirect: 'error',
    cache: 'no-store',
  })
  return readAnswer(response, auth, session, generation)
}

// Tells the service how a step went, so that a kind of phone that fails can be
// paused. Nobody waits for it, and it may fail.
export function reportOutcome(auth, step, result) {
  recordingsRequest(auth, '/outcome', {
    method: 'POST',
    body: {step, result},
  }).catch(() => {})
}

// Straight to the bucket, with the address and headers that the service gave.
export async function putPart({url, headers}, bytes, signal) {
  const all = combineAbortSignals(signal, AbortSignal.timeout(120000))
  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers,
      body: bytes,
      signal: all.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) {
      // An address runs out after some minutes, so the next try asks anew.
      const error = new RecordingsError(response.status)
      error.bucket = true
      throw error
    }
  } finally {
    all.cleanup?.()
  }
}

export const storyPath = (id, rest = '') =>
  `/stories/${encodeURIComponent(id)}${rest}`

export const storyAction = (auth, id, action) =>
  recordingsRequest(auth, storyPath(id, `/${action}`), {
    method: 'POST',
    body: {},
  })

export const loadStory = (auth, id, options) =>
  recordingsRequest(auth, storyPath(id), options).then(
    answer => answer.story ?? answer
  )

// `more` says that the service left out the oldest ones.
export async function listStories(auth, {q, ...filters} = {}) {
  const params = new URLSearchParams(filters).toString()
  const answer =
    q === undefined
      ? await recordingsRequest(
          auth,
          params ? `/stories?${params}` : '/stories'
        )
      : await recordingsRequest(auth, '/stories/search', {
          method: 'POST',
          body: {q},
        })
  return Array.isArray(answer)
    ? {stories: answer, more: false}
    : {stories: answer.stories ?? [], more: Boolean(answer.more)}
}

export const loadStories = (auth, query) =>
  listStories(auth, query).then(({stories}) => stories)
