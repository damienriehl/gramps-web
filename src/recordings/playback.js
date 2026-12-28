// Gets one take ready to play. Until the processed file exists, the parts are
// joined here: in order, they are the file that the phone recorded.
import {recordingsRequest, RecordingsError, storyPath} from './api.js'
import {answersOf, isInterview} from './interview.js'

const AT_ONCE = 4

async function fetchParts(urls, onProgress, signal) {
  const blobs = new Array(urls.length)
  let next = 0
  let done = 0
  const work = async () => {
    while (next < urls.length) {
      const at = next
      next += 1
      const response = await fetch(urls[at], {
        signal,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw new RecordingsError(response.status)
      blobs[at] = await response.blob()
      done += 1
      onProgress?.(done / urls.length)
    }
  }
  await Promise.all(Array.from({length: AT_ONCE}, work))
  return blobs
}

// This browser cannot play what the other device recorded. The home computer
// makes a file for everybody, which takes some minutes.
export class NotReadyError extends Error {}

// Without a type, only trying tells. Chrome records "vp9" in an MP4 file, but
// says yes only to the long name of it.
export const mayPlay = (mime, media) =>
  !mime ||
  [mime, mime.replace(/\bvp9\b/, 'vp09.00.31.08')].some(type =>
    media.canPlayType(type)
  )

// Answers {url, release}. `release` gives the memory back.
export async function openTake(
  auth,
  story,
  take,
  {onProgress, signal, media: player} = {}
) {
  const ask = () =>
    recordingsRequest(
      auth,
      storyPath(story, `/media?take=${encodeURIComponent(take)}`),
      {signal}
    )
  let media = await ask()
  if (media.processed) return {url: media.processed, release() {}}
  if (!media.parts?.length) throw new RecordingsError(404)
  // Before a long download that would end in a black picture
  if (player && !mayPlay(media.mime, player)) throw new NotReadyError()
  let blobs
  try {
    blobs = await fetchParts(media.parts, onProgress, signal)
  } catch (error) {
    // The addresses last ten minutes, which a slow line can use up.
    if (!(error instanceof RecordingsError)) throw error
    media = await ask()
    blobs = await fetchParts(media.parts, onProgress, signal)
  }
  // The type without its codecs: a player finds those in the file itself.
  const type = (media.mime ?? '').split(';')[0]
  const url = URL.createObjectURL(new Blob(blobs, {type}))
  return {url, release: () => URL.revokeObjectURL(url)}
}

export const takeId = take => take.take ?? take.id

export const playableTakes = story =>
  story?.takes?.filter(take => take.duration_ms !== 0 && take.parts !== 0) ?? []

// Play the shared answers together, or one left-out answer by itself.
export function playlistOf(story, alone = null) {
  if (!isInterview(story)) return playableTakes(story)
  const chosen = new Set(
    answersOf(story)
      .filter(answer =>
        alone === null ? !answer.isOut : answer.index === alone && answer.isOut
      )
      .flatMap(answer => answer.takes)
  )
  return story.takes.filter(take => chosen.has(take))
}

export function clockStarts(story, interview) {
  const starts = new Map()
  const add = takes => {
    let offset = 0
    for (const take of takes) {
      starts.set(takeId(take), offset)
      offset += take.duration_ms ?? 0
    }
  }
  if (!interview || !isInterview(story)) {
    add(playableTakes(story))
  } else {
    add(playlistOf(story))
    for (const answer of answersOf(story)) {
      if (answer.isOut) add(answer.takes)
    }
  }
  return starts
}

// Which take a moment of the story falls in, and how far into it
export function findMoment(takes, ms) {
  let left = Math.max(0, ms)
  for (let index = 0; index < takes.length; index += 1) {
    const length = takes[index].duration_ms ?? 0
    if (left < length || index === takes.length - 1) {
      return {index, ms: Math.min(left, length)}
    }
    left -= length
  }
  return {index: 0, ms: 0}
}

export const startOf = (takes, index) =>
  takes.slice(0, index).reduce((sum, take) => sum + (take.duration_ms ?? 0), 0)
