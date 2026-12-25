// How the pages say lengths, names and places of a story
import {personName, nameText} from '../personName.js'

export function clock(ms) {
  const seconds = Math.floor(ms / 1000)
  const two = number => String(number).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return hours
    ? `${hours}:${two(minutes)}:${two(seconds % 60)}`
    : `${minutes}:${two(seconds % 60)}`
}

// "40 seconds", "1 minute", "12 minutes", rounded down: what is said to be
// saved has to be saved
export function spokenLength(ms, translate) {
  const seconds = Math.floor(ms / 1000)
  if (seconds === 1) return translate('1 second')
  if (seconds < 60) return translate('%s seconds', seconds)
  const minutes = Math.floor(seconds / 60)
  return minutes === 1
    ? translate('1 minute')
    : translate('%s minutes', minutes)
}

// The service calls the handle of somebody in the tree `person`.
export const person = value =>
  value && (value.person || value.name)
    ? {handle: value.person ?? null, name: value.name ?? ''}
    : null

export const isToldBy = (story, somebody) => {
  const teller = person(story?.storyteller)?.handle
  return Boolean(teller) && teller === somebody?.handle
}

export const personForService = ({handle, name}) => ({person: handle, name})

export const samePerson = (a, b) =>
  Boolean(a && b) &&
  (a.handle || b.handle ? a.handle === b.handle : a.name === b.name)

// ---- The page on which somebody tapped Record ----

// The kinds that the service knows, and where the tree keeps them
const endpoints = {
  person: 'people',
  place: 'places',
  document: 'sources',
  photo: 'media',
  story: 'sources',
}
const pages = {document: 'source', photo: 'media', story: 'blog'}
const alsoCalled = {source: 'document', media: 'photo'}

// ?from=person:HANDLE. A page of another kind still records, without a note
// of where it began.
export function readSpark(search) {
  const from = new URLSearchParams(search).get('from') ?? ''
  const at = from.indexOf(':')
  const word = from.slice(0, at)
  const type = alsoCalled[word] ?? word
  const handle = from.slice(at + 1)
  return at > 0 &&
    Object.hasOwn(endpoints, type) &&
    /^[\w-]{1,64}$/.test(handle)
    ? {type, handle, title: ''}
    : null
}

const pictureOf = ({media_list: list} = {}) =>
  list?.[0]?.ref ? {handle: list[0].ref, rect: list[0].rect ?? []} : null

const known = new Map()

// Name and face of somebody in the tree. Null if this reader may not see them.
export function findPerson(appState, handle) {
  if (!known.has(handle)) {
    const asked = appState
      .apiGet(`/api/people/${encodeURIComponent(handle)}?profile=self`)
      .then(({data}) =>
        data
          ? {
              handle,
              name: personName(data),
              picture: pictureOf(data),
              path: `person/${data.gramps_id}`,
            }
          : null
      )
    known.set(handle, asked)
    asked.then(found => found || known.delete(handle))
  }
  return known.get(handle)
}

const titleOf = (type, data) => {
  if (type === 'place') return data.name?.value ?? data.title ?? ''
  if (type === 'photo') return data.desc ?? ''
  return data.title ?? ''
}

// What it is called, where its page is, and who is in it
export async function describeSpark(appState, spark) {
  const {type, handle} = spark
  if (type === 'person') {
    const found = await findPerson(appState, handle)
    return found
      ? {title: found.name, people: [found], path: found.path, only: true}
      : null
  }
  const {data} = await appState.apiGet(
    `/api/${endpoints[type]}/${encodeURIComponent(handle)}${
      type === 'photo' ? '?backlinks=true&extend=all' : ''
    }`
  )
  if (!data) return null
  const people = (data.extended?.backlinks?.person ?? [])
    .slice(0, 6)
    .map(row => ({
      handle: row.handle,
      name: nameText(row.primary_name),
      picture: pictureOf(row),
    }))
  return {
    title: titleOf(type, data),
    people,
    only: people.length === 1,
    path: `${pages[type] ?? type}/${data.gramps_id}`,
  }
}

export const sparkWords = {
  person: 'Told while looking at this person',
  place: 'Told while looking at this place',
  document: 'Told while looking at this document',
  photo: 'Told while looking at this photo',
  story: 'Told while reading this story',
}

// For parts that only this page holds, because the device has no room
export const fullWords = ({userAgent = ''} = globalThis.navigator ?? {}) =>
  /iPhone|Android.+Mobile/.test(userAgent)
    ? 'This phone is almost full. Keep this page open until your story is sent.'
    : 'This device is almost full. Keep this page open until your story is sent.'

// "The first 4 minutes are saved." Only what the service has confirmed counts
// as saved. The rest is still on this device.
export function savedWords(
  {savedMs = 0, recordedMs = 0, isUnsure = false, waiting = 1},
  translate
) {
  const saved = Math.floor(savedMs / 1000)
  const minutes = Math.floor(saved / 60)
  const parts = []
  if (minutes === 1) parts.push(translate('The first minute is saved.'))
  else if (saved > 1) {
    const length = spokenLength(savedMs, translate)
    parts.push(translate('The first %s are saved.', length))
  }
  // A part that has arrived but does not play yet needs no words.
  if (recordedMs - savedMs > 1 && waiting && !(isUnsure && parts.length)) {
    parts.push(
      translate(
        parts.length
          ? 'The rest is still sending.'
          : 'Your story is still sending.'
      )
    )
  }
  return parts.join(' ')
}
