// The recordings service is a separate program behind the site's own address.
// While it does not answer, or says that it is off, the site shows nothing of it.
import {jwtDecode} from 'jwt-decode'
import {combineAbortSignals} from '../abortSignals.js'
import {sendWithAuthRetry, SessionExpiredError} from '../api.js'

// The only place that names the service's address
export const RECORDINGS_API = '/recordings/api'
const CONFIG_PATIENCE = 2000

export class RecordingsError extends Error {
  constructor(status, {error, message} = {}) {
    super(typeof message === 'string' ? message : `Recordings: ${status}`)
    this.status = status
    this.code = error
    // Words from the service that a person can read
    this.words = typeof message === 'string' ? message : ''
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

async function readAnswer(response) {
  const data =
    response.status === 204 ? {} : await response.json().catch(() => null)
  if (!response.ok || !data) {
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

// With `account`, nothing leaves under anybody else's name, whoever has signed
// in on this device meanwhile.
export async function recordingsRequest(
  auth,
  path,
  {method = 'GET', body, idempotencyKey, signal, timeout = 20000, account} = {}
) {
  const session = auth?.session
  const page = combineAbortSignals(session?.signal, signal)
  const all = combineAbortSignals(page.signal, AbortSignal.timeout(timeout))
  try {
    const {response} = await sendWithAuthRetry(
      auth,
      token => {
        if (account && accountOf(token) !== account)
          throw new SessionExpiredError()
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
      {session}
    )
    return await readAnswer(response)
  } finally {
    all.cleanup?.()
    page.cleanup?.()
  }
}

// One answer per account and page load. `null` means off.
const configs = new Map()

export function recordingsConfig(auth) {
  const account = auth?.claims?.sub
  if (!account) return Promise.resolve(null)
  if (!configs.has(account)) configs.set(account, askConfig(auth))
  return configs.get(account)
}

export const forgetRecordingsConfig = () => configs.clear()

// The page asks this whether or not the service exists, so a refusal must not
// renew or end the session: it only means "off".
async function askConfig(auth) {
  let timer
  try {
    const answer = await Promise.race([
      fetchConfig(auth),
      new Promise((_resolve, reject) => {
        timer = setTimeout(reject, CONFIG_PATIENCE, new Error('timeout'))
      }),
    ])
    return answer?.enabled === true ? {features: {}, ...answer} : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function fetchConfig(auth) {
  const token = auth.getValidAccessToken
    ? await auth.getValidAccessToken()
    : auth.accessToken
  const response = await fetch(`${RECORDINGS_API}/config`, {
    headers: headersFor(token),
    signal: AbortSignal.timeout(CONFIG_PATIENCE),
    redirect: 'error',
    cache: 'no-store',
  })
  return readAnswer(response)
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

export const loadStory = (auth, id) =>
  recordingsRequest(auth, storyPath(id)).then(answer => answer.story ?? answer)

// `more` says that the service left out the oldest ones.
export const listStories = (auth, query) =>
  recordingsRequest(auth, `/stories?${new URLSearchParams(query)}`).then(
    answer =>
      Array.isArray(answer)
        ? {stories: answer, more: false}
        : {stories: answer.stories ?? [], more: Boolean(answer.more)}
  )

export const loadStories = (auth, query) =>
  listStories(auth, query).then(({stories}) => stories)
