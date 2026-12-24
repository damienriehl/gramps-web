// Leftovers of the programs a tree went through on its way here: change stamps,
// record numbers and import logs. They say nothing about a person, so pages
// leave them out. Nothing is deleted: editors find them under "Technical
// details" and in edit mode.

import {plainNoteText} from './legacyHtml.js'
import {textWords} from './noteLines.js'
import {typeString} from './util.js'

const TECHNICAL_TYPE =
  /^(?:_?(?:UPD|UID|RIN|REFN|CHAN|CREA)|(?:user )?reference number|(?:automated )?record id(?:entification)? number|unique (?:record )?identifier)$/i

export function isTechnicalType(type) {
  return TECHNICAL_TYPE.test(typeString(type).trim())
}

// Whether programs wrote every line of a note. One word of anything else keeps
// the note.
export function isImportLog(text) {
  const plain = plainNoteText(text)
  return !!plain.trim() && !textWords(plain).trim()
}

// Whether an object, given with its type as in search results, is a leftover
export function isTechnicalObject(type, object) {
  if (type === 'event') return isTechnicalType(object?.type)
  if (type === 'note') return isImportLog(object?.text?.string)
  return false
}

const split = (list, test) => [
  list.filter((entry, i) => !test(entry, i)),
  list.filter(test),
]

// Splits an object that was fetched with `extend=all&profile=all` into what its
// page shows and its technical leftovers, or null if it has none. The events of
// the object, its profile and its references stay in step.
export function splitTechnical(data) {
  const events = data?.extended?.events ?? []
  const notes = data?.extended?.notes ?? []
  const technicalEvents = new Set(
    events.filter(event => isTechnicalType(event?.type)).map(e => e.handle)
  )
  const technicalNotes = new Set(
    notes.filter(note => isImportLog(note?.text?.string)).map(n => n.handle)
  )
  const [attributes, technicalAttributes] = split(
    data?.attribute_list ?? [],
    attribute => isTechnicalType(attribute?.type)
  )
  if (
    !technicalEvents.size &&
    !technicalNotes.size &&
    !technicalAttributes.length
  ) {
    return {data, technical: null}
  }
  const isTechnicalEvent = (_, i) => technicalEvents.has(events[i]?.handle)
  const [shownEvents, otherEvents] = split(events, isTechnicalEvent)
  const [shownProfiles, otherProfiles] = split(
    data.profile?.events ?? [],
    isTechnicalEvent
  )
  return {
    data: {
      ...data,
      ...(data.event_ref_list && {
        event_ref_list: data.event_ref_list.filter(
          ({ref}) => !technicalEvents.has(ref)
        ),
      }),
      ...(data.attribute_list && {attribute_list: attributes}),
      ...(data.note_list && {
        note_list: data.note_list.filter(ref => !technicalNotes.has(ref)),
      }),
      ...(data.profile && {profile: {...data.profile, events: shownProfiles}}),
      extended: {
        ...data.extended,
        events: shownEvents,
        notes: notes.filter(({handle}) => !technicalNotes.has(handle)),
      },
    },
    technical: {
      events: otherEvents,
      profiles: otherProfiles,
      attributes: technicalAttributes,
      notes: notes.filter(({handle}) => technicalNotes.has(handle)),
    },
  }
}
