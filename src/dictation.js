import {combineAbortSignals} from './abortSignals.js'
import {recordingsRequest} from './recordings/api.js'

const duration = 20000
const maxClipBytes = 1024 * 1024
const mediaTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']

export function dictationMimeType() {
  if (typeof globalThis.navigator?.mediaDevices?.getUserMedia !== 'function')
    return undefined
  return mediaTypes.find(type =>
    globalThis.MediaRecorder?.isTypeSupported?.(type)
  )
}

function waitForPoll(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, 700)
    signal.addEventListener('abort', abort, {once: true})
  })
}

function capture(stream, mimeType, signal, onRecording) {
  return new Promise((resolve, reject) => {
    const recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond: 48000,
    })
    const chunks = []
    const stop = () => {
      clearTimeout(timer)
      if (recorder.state !== 'inactive') recorder.stop()
    }
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
    const abort = () => {
      finish()
      stop()
      reject(signal.reason)
    }
    recorder.addEventListener('dataavailable', event => {
      if (event.data.size) chunks.push(event.data)
    })
    recorder.addEventListener(
      'error',
      event => {
        finish()
        reject(event.error ?? new Error())
      },
      {once: true}
    )
    recorder.addEventListener(
      'stop',
      () => {
        finish()
        resolve(new Blob(chunks, {type: recorder.mimeType || mimeType}))
      },
      {once: true}
    )
    const timer = setTimeout(stop, duration)
    try {
      recorder.start()
    } catch (error) {
      finish()
      throw error
    }
    signal.addEventListener('abort', abort, {once: true})
    onRecording(stop)
  })
}

export async function recordDictation(signal, onRecording) {
  const mimeType = dictationMimeType()
  if (!mimeType)
    throw new DOMException(
      'No supported microphone recording',
      'NotSupportedError'
    )
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({audio: true})
  try {
    signal.throwIfAborted()
    const clip = await capture(stream, mimeType, signal, onRecording)
    if (!clip.size || clip.size > maxClipBytes)
      throw new Error('Invalid clip size')
    return clip
  } finally {
    stream.getTracks().forEach(track => track.stop())
  }
}

export async function transcribeDictation(auth, clip, pageSignal) {
  const session = auth?.session
  const {signal, cleanup} = combineAbortSignals(
    pageSignal,
    AbortSignal.timeout(60000)
  )
  let path
  try {
    const {id} = await recordingsRequest(auth, '/dictations', {
      method: 'POST',
      body: clip,
      signal,
      timeout: 15000,
    })
    if (typeof id !== 'string' || !id) throw new Error('Missing dictation')
    path = `/dictations/${encodeURIComponent(id)}`
    for (;;) {
      const {state, text} = await recordingsRequest(auth, path, {signal})
      if (state === 'done' && typeof text === 'string') return text.trim()
      if (state !== 'waiting') throw new Error('Dictation failed')
      await waitForPoll(signal)
    }
  } finally {
    cleanup?.()
    if (path && session === auth?.session) {
      await recordingsRequest(auth, path, {
        method: 'DELETE',
        timeout: 2000,
      }).catch(() => {})
    }
  }
}

export function dictationFields(text) {
  const words = text
    .trim()
    .replace(/^[,.;:]+|[,.;:]+$/g, '')
    .trim()
  const [, name, fact, details] =
    words.match(
      /^(.*?)[,\s]*(?:\b(was born|born|died|married)\b)[,\s]*(.*)$/i
    ) ?? []
  const [, date, place] = details?.match(/^(.*?)\s+(?:in|at)\s+(.+)$/i) ?? []
  const fullName = (fact ? name : words)
    .replace(
      /^(?:my (?:son|daughter|child|mother|father|parent|brother|sister|sibling|husband|wife|partner)(?:'s name is| is)?\b|(?:the |their )?name is\b)\s*[:,]?\s*/i,
      ''
    )
    .replace(/[,.;:]+$/, '')
    .trim()
  return {
    fullName,
    fact: fact?.toLowerCase(),
    date: (date ?? details ?? words).replace(/^(?:on|in)\s+/i, '').trim(),
    place:
      place?.trim() ?? (details ?? words).replace(/^(?:in|at)\s+/i, '').trim(),
  }
}
