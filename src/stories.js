/*
Stories are events of the type "Story", or "Shipwreck". The description is the
title, and the note tells what happened.
*/

import {fetchByHandles, readBatches} from './paging.js'
import {displayDate} from './displayDate.js'
import {plainNoteText} from './legacyHtml.js'
import {eventTypeKey} from './mapFilters.js'
import {textWords} from './noteLines.js'

const STORY_TYPES = new Set(['Story', 'Shipwreck'])

// The tag of the few stories that show while the whole world is on the map
export const HIGHLIGHT_TAG = 'Map highlight'
// From here on, all of them show.
export const STORY_ZOOM = 7

export const isStory = event => STORY_TYPES.has(eventTypeKey(event?.type))

// "Story: The kite field at Larkmoor, spring 1923"
export const storyTitle = ({description, date}, translate) => {
  const when = displayDate(date ?? '')
  // the title may name the time already
  const known = when && (description ?? '').includes(when.match(/\d{4}/)?.[0])
  const title = [description?.trim(), known ? '' : when]
    .filter(Boolean)
    .join(', ')
  return title ? translate('Story: %s', title) : translate('Story')
}

export const isHighlight = event =>
  (event?.extended?.tags ?? []).some(({name}) => name === HIGHLIGHT_TAG)

// The paragraphs of the notes of a story, without what programs left in them
export const storyParagraphs = notes =>
  (notes ?? [])
    .flatMap(note =>
      textWords(plainNoteText(note?.text?.string ?? '')).split(/\n\s*\n|\r?\n/)
    )
    .map(text => text.trim())
    .filter(Boolean)

// Every story in the tree that this reader may see, with its notes and people,
// the oldest first. The first request is the map's.
export async function loadWrittenStories(apiGet, lang) {
  const {data, error, stalled} = await readBatches(
    apiGet,
    'stories:' + lang,
    async get => {
      const events = await get('/api/events/?keys=date,handle,place,type')
      if (!Array.isArray(events.data))
        return {error: events.error || 'request failed'}
      const handles = events.data.filter(isStory).map(({handle}) => handle)
      return fetchByHandles(
        get,
        handles,
        batch =>
          `/api/events/?handles=${batch.join(
            ','
          )}&extend=note_list&profile=participants&locale=${lang || 'en'}`
      )
    }
  )
  if (error) throw Object.assign(new Error(error), {stalled})
  const day = ({date}) => date?.sortval || Number.MAX_SAFE_INTEGER
  return data.sort((a, b) => day(a) - day(b))
}

// The recording in which somebody tells the story: the first private sound file
// of the event. Its attributes "Speaker" and "Seconds" describe it.
export function storyClip(media) {
  const clip = (media ?? []).find(
    ({mime, private: isPrivate}) => isPrivate && mime?.startsWith('audio/')
  )
  if (!clip) return null
  const attribute = name =>
    clip.attribute_list?.find(({type}) => (type?.string ?? type) === name)
      ?.value
  return {
    handle: clip.handle,
    speaker: attribute('Speaker') ?? '',
    seconds: Number(attribute('Seconds')) || 0,
  }
}
