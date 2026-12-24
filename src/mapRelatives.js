/*
Whose places the map shows: a person's ancestors and descendants, a side of the
family, or everyone. All of it follows from two light lists, the people and the
families of the tree with their links and events, so that switching between
choices needs no further request.
*/

export const GROUP_MINE = 'mine'
export const GROUP_PERSON = 'person'
export const GROUP_SIDE = 'side'
export const GROUP_ALL = 'all'

export const SCOPE_BOTH = 'both'
export const SCOPE_ANCESTORS = 'ancestors'
export const SCOPE_DESCENDANTS = 'descendants'
export const SCOPES = [SCOPE_BOTH, SCOPE_ANCESTORS, SCOPE_DESCENDANTS]

export const PEOPLE_URL =
  '/api/people/?keys=handle,event_ref_list,family_list,parent_family_list,tag_list'
export const FAMILIES_URL =
  '/api/families/?keys=handle,father_handle,mother_handle,child_ref_list,event_ref_list'

// A tag for a whole side of the family ends in "side", such as "Mother's side".
// Tags for in-laws or for review do not. A site can set another pattern as
// `mapSideTagPattern` in config.js.
const SIDE_TAG_PATTERN = '\\sside$'

const refHandles = refs => (refs ?? []).map(ref => ref?.ref).filter(Boolean)

export function buildFamilyLinks(people, families) {
  return {
    people: new Map(
      people.map(person => [
        person.handle,
        {
          events: refHandles(person.event_ref_list),
          families: person.family_list ?? [],
          parentFamilies: person.parent_family_list ?? [],
          tags: person.tag_list ?? [],
        },
      ])
    ),
    families: new Map(
      families.map(family => [
        family.handle,
        {
          parents: [family.father_handle, family.mother_handle].filter(Boolean),
          children: refHandles(family.child_ref_list),
          events: refHandles(family.event_ref_list),
        },
      ])
    ),
  }
}

// The person and everyone reached by repeating a step. A person counts once,
// so a loop in the records ends.
function walk({people}, start, step) {
  const reached = new Set()
  const queue = [start]
  while (queue.length > 0) {
    const handle = queue.pop()
    const person = people.get(handle)
    if (person && !reached.has(handle)) {
      reached.add(handle)
      queue.push(...step(person))
    }
  }
  return reached
}

const inFamilies = ({families}, handles, key) =>
  handles.flatMap(handle => families.get(handle)?.[key] ?? [])

// The person's line within a scope, and the spouses of that line. The brothers
// and sisters of ancestors, and their children, are in neither.
export function findRelatives(links, handle, scope = SCOPE_BOTH) {
  const line = new Set()
  if (scope !== SCOPE_DESCENDANTS) {
    walk(links, handle, person =>
      inFamilies(links, person.parentFamilies, 'parents')
    ).forEach(h => line.add(h))
  }
  if (scope !== SCOPE_ANCESTORS) {
    walk(links, handle, person =>
      inFamilies(links, person.families, 'children')
    ).forEach(h => line.add(h))
  }
  const spouses = new Set()
  if (scope !== SCOPE_ANCESTORS) {
    line.forEach(h =>
      inFamilies(links, links.people.get(h).families, 'parents').forEach(
        parent => {
          if (!line.has(parent) && links.people.has(parent)) spouses.add(parent)
        }
      )
    )
  }
  return {line, spouses}
}

export function findTagged(links, tag) {
  const line = new Set()
  links.people.forEach(({tags}, handle) => {
    if (tags.includes(tag)) line.add(handle)
  })
  return {line, spouses: new Set()}
}

export function findEveryone(links) {
  return {line: new Set(links.people.keys()), spouses: new Set()}
}

// The events of each member: their own, and those of the families they are a
// parent in. A spouse brings only their own, not those of other marriages.
export function eventsByMember(links, {line, spouses}) {
  const events = new Map()
  line.forEach(handle => {
    const person = links.people.get(handle)
    events.set(handle, [
      ...person.events,
      ...inFamilies(links, person.families, 'events'),
    ])
  })
  spouses.forEach(handle => {
    events.set(handle, links.people.get(handle).events)
  })
  return events
}

export function countMembersWithEvent(memberEvents, eventHandles) {
  let count = 0
  memberEvents.forEach(events => {
    if (events.some(handle => eventHandles.has(handle))) count += 1
  })
  return count
}

function sideTagPattern() {
  try {
    return new RegExp(
      window.grampsjsConfig?.mapSideTagPattern || SIDE_TAG_PATTERN,
      'i'
    )
  } catch {
    return new RegExp(SIDE_TAG_PATTERN, 'i')
  }
}

// The tags for the sides of the family that anyone carries, by name.
export function findSideTags(tags, links) {
  const pattern = sideTagPattern()
  const used = new Set()
  links.people.forEach(person => person.tags.forEach(tag => used.add(tag)))
  return tags
    .filter(({handle, name}) => used.has(handle) && pattern.test(name ?? ''))
    .map(({handle, name}) => ({handle, name}))
    .sort((a, b) => a.name.localeCompare(b.name))
}
