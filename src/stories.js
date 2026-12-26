/*
Stories are events of the type "Story", or "Shipwreck". The description is the
title, and the note tells what happened.
*/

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

const AT_ONCE = 100

// Every story in the tree that this reader may see, with its notes and people,
// the oldest first. The first request is the map's.
export async function loadWrittenStories(apiGet, lang) {
  const ask = async url => {
    const {data, error} = await apiGet(url)
    if (!Array.isArray(data)) throw new Error(error)
    return data
  }
  const events = await ask('/api/events/?keys=date,handle,place,type')
  const handles = events.filter(isStory).map(({handle}) => handle)
  const groups = []
  for (let at = 0; at < handles.length; at += AT_ONCE)
    groups.push(handles.slice(at, at + AT_ONCE).join(','))
  const stories = await Promise.all(
    groups.map(group =>
      ask(
        `/api/events/?handles=${group}&extend=note_list&profile=participants&locale=${
          lang || 'en'
        }`
      )
    )
  )
  const day = ({date}) => date?.sortval || Number.MAX_SAFE_INTEGER
  return stories.flat().sort((a, b) => day(a) - day(b))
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
