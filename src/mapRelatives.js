/*
Whose places the map shows: a person's ancestors and descendants, the line of one
of their parents, or everyone. All of it follows from two light lists, the people and the
families of the tree with their links and events, so that switching between
choices needs no further request.
*/

export const GROUP_MINE = 'mine'
export const GROUP_PERSON = 'person'
export const GROUP_FATHER = 'father'
export const GROUP_MOTHER = 'mother'
export const GROUP_ALL = 'all'

export const SCOPE_BOTH = 'both'
export const SCOPE_ANCESTORS = 'ancestors'
export const SCOPE_DESCENDANTS = 'descendants'
export const SCOPES = [SCOPE_BOTH, SCOPE_ANCESTORS, SCOPE_DESCENDANTS]

export const PEOPLE_URL =
  '/api/people/?keys=handle,event_ref_list,family_list,parent_family_list'
export const FAMILIES_URL =
  '/api/families/?keys=handle,father_handle,mother_handle,child_ref_list,event_ref_list'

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
        },
      ])
    ),
    families: new Map(
      families.map(family => [
        family.handle,
        {
          father: family.father_handle || [],
          mother: family.mother_handle || [],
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

// Everyone married to one of these people but not among them.
function findSpouses(links, handles) {
  const spouses = new Set()
  handles.forEach(handle =>
    inFamilies(links, links.people.get(handle).families, 'parents').forEach(
      spouse => {
        if (!handles.has(spouse) && links.people.has(spouse)) {
          spouses.add(spouse)
        }
      }
    )
  )
  return spouses
}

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
  const spouses =
    scope === SCOPE_ANCESTORS ? new Set() : findSpouses(links, line)
  return {line, spouses}
}

// A parent of the person by their role in the family the person was born into
// or else grew up in; undefined if the tree does not have that parent.
export function findParent(links, handle, role) {
  return inFamilies(
    links,
    links.people.get(handle)?.parentFamilies ?? [],
    role
  ).find(parent => links.people.has(parent))
}

// One side of a family: the parent and all their ancestors, with the spouses
// of those ancestors. The parent's own spouse belongs to the other side.
export function findParentSide(links, parent) {
  const line = walk(links, parent, person =>
    inFamilies(links, person.parentFamilies, 'parents')
  )
  const ancestors = new Set(line)
  ancestors.delete(parent)
  const spouses = findSpouses(links, ancestors)
  line.forEach(handle => spouses.delete(handle))
  return {line, spouses}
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
