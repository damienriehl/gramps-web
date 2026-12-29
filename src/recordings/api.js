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

// One config and one retry schedule for the signed-in session.
const CONFIG_RETRY_DELAYS = [20000, 40000, 80000]
let configEntry
let path
let visit = 0
export function recordingsVisit(next = globalThis.location?.pathname) {
  if (next !== path) {
    path = next
    visit += 1
  }
  return visit
}

const sameSession = (auth, entry) =>
  entry &&
  entry.account === auth?.claims?.sub &&
  entry.session === auth?.session &&
  !entry.session?.signal?.aborted

export function forgetRecordingsConfig() {
  clearTimeout(configEntry?.timer)
  configEntry?.controller.abort()
  configEntry = undefined
}

window.addEventListener('user:loggedout', forgetRecordingsConfig)
window.addEventListener('reading:blocked', ({detail: {auth}}) => {
  if (sameSession(auth, configEntry)) clearTimeout(configEntry.timer)
})

export async function recordingsConfig(
  auth,
  {patience = CONFIG_PATIENCE, again = false, fresh = false, onError} = {}
) {
  const account = auth?.claims?.sub
  if (!account || auth.session?.signal?.aborted) return null
  const session = auth.session
  const page = recordingsVisit()
  const waitForAnswer = patience >= LONG_PATIENCE
  if (!sameSession(auth, configEntry)) {
    forgetRecordingsConfig()
    const controller = new AbortController()
    configEntry = {account, session, controller}
    session?.signal?.addEventListener('abort', forgetRecordingsConfig, {
      once: true,
      signal: controller.signal,
    })
  }
  const entry = configEntry
  const restart =
    (fresh || (entry.provisional && (again || entry.page !== page))) &&
    !auth.readingBlock
  if (!entry.answer || restart) {
    clearTimeout(entry.timer)
    entry.retries = 0
    entry.missedOn = undefined
    entry.lost = false
    if (!entry.pending) startConfig(auth, entry)
  }
  entry.page = page
  if (!again && !waitForAnswer && entry.missedOn === page) return null
  const answer = waitForAnswer
    ? await entry.answer
    : await within(patience, entry.answer).catch(() => undefined)
  if (entry !== configEntry || !sameSession(auth, entry)) return null
  if (answer !== undefined) {
    if (again || waitForAnswer) entry.missedOn = undefined
    if (entry.error) onError?.(entry.error)
    return answer
  }
  entry.missedOn = page
  return null
}

export const isConfigLost = auth =>
  Boolean(sameSession(auth, configEntry) && configEntry.lost)

export const isConfigRetrying = auth =>
  Boolean(sameSession(auth, configEntry) && configEntry.retrying)

function startConfig(auth, entry, automatic = false) {
  entry.pending = true
  entry.answer = askConfig(auth, entry, automatic)
}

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

async function askConfig(auth, entry, automatic) {
  const announce = automatic || entry.retrying
  const generation = auth.readingGeneration
  const request = new AbortController()
  const signal = combineAbortSignals(entry.controller.signal, request.signal)
  let answer
  let error
  try {
    answer = await within(
      LONG_PATIENCE,
      fetchConfig(auth, entry, generation, signal.signal, automatic)
    )
  } catch (failure) {
    error = failure
  } finally {
    request.abort()
    signal.cleanup?.()
  }
  entry.pending = false
  if (entry !== configEntry || !sameSession(auth, entry)) return null
  const {enabled, retry} = answer ?? {}
  entry.error = error
  entry.provisional = typeof enabled !== 'boolean' || retry === true
  const delay = CONFIG_RETRY_DELAYS[entry.retries]
  entry.retrying = retry === true && delay !== undefined && !auth.readingBlock
  entry.lost = entry.provisional && (enabled !== true || !entry.retrying)
  if (entry.retrying) {
    entry.timer = setTimeout(() => {
      if (
        entry !== configEntry ||
        !sameSession(auth, entry) ||
        auth.readingBlock
      )
        return
      entry.retries += 1
      startConfig(auth, entry, true)
    }, delay)
  }
  if (!(automatic && error))
    entry.value = enabled === true ? {features: {}, ...answer} : null
  const config = entry.value
  if (announce) {
    window.dispatchEvent(
      new CustomEvent('recordings:config', {detail: {auth, config, error}})
    )
  }
  return config
}

async function fetchConfig(auth, entry, generation, signal, automatic) {
  const token = auth.getValidAccessToken
    ? await auth.getValidAccessToken()
    : auth.accessToken
  signal.throwIfAborted()
  if (!sameSession(auth, entry)) throw new SessionExpiredError()
  const {session} = entry
  auth.assertSession?.(session)
  if (automatic && (auth.readingBlock || generation !== auth.readingGeneration))
    throw new SessionExpiredError()
  const response = await fetch(`${RECORDINGS_API}/config`, {
    headers: headersFor(token),
    signal,
    redirect: 'error',
    cache: 'no-store',
  })
  signal.throwIfAborted()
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
