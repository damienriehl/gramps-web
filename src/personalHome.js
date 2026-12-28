/*
What the Home of a signed-in relative shows first: one large photograph of a
relative who has died, a few smaller ones, then a few stories. Only items that
somebody tagged for the Home count. All of it follows from the light lists of
people and families, so nothing here asks the server about a single person.
Where the data leave a doubt, the item stays out.
*/

import {joinAccountKey} from './companionJoin.js'
import {eventTypeKey} from './mapFilters.js'
import {storyParagraphs} from './stories.js'

// false brings back the former Home
export const PERSONAL_HOME = true

export const HOME_TAG = 'Home page'
export const LEAD_TAG = 'Home page lead'

const tagRules = encodeURIComponent(
  JSON.stringify({rules: [{name: 'HasTag', values: [HOME_TAG]}]})
)

export const PEOPLE_URL =
  '/api/people/?keys=handle,gramps_id,family_list,parent_family_list,media_list,death_ref_index'
export const FAMILIES_URL =
  '/api/families/?keys=handle,father_handle,mother_handle,child_ref_list'
export const STORIES_URL = `/api/events/?rules=${tagRules}&extend=note_list,tag_list&profile=participants&keys=handle,gramps_id,description,profile,extended`
export const MEDIA_URL = `/api/media/?rules=${tagRules}&extend=tag_list&keys=handle,checksum,mime,extended`

export const TAGS_URL = '/api/tags/?keys=handle,name'

// The handles of the two tags, each only when exactly one tag has that name
export function tagHandles(tags) {
  const list = Array.isArray(tags) ? tags : []
  const one = name => {
    const found = list.filter(t => t?.name === name)
    return found.length === 1 && found[0].handle ? found[0].handle : null
  }
  return {home: one(HOME_TAG), lead: one(LEAD_TAG)}
}

export const detailsUrl = (handles, lang) =>
  `/api/people/?handles=${handles
    .map(encodeURIComponent)
    .join(',')}&profile=self&extend=event_ref_list&locale=${encodeURIComponent(
    lang
  )}`

const UP_LIMIT = 6
const DOWN_LIMIT = 4

// Items are checked by the handle of the tag, never by its name
const hasTag = (item, handle) =>
  !!handle && (item?.extended?.tags ?? []).some(t => t?.handle === handle)

// ---- who is near the reader --------------------------------------------

function buildGraph(people, families) {
  const person = new Map()
  people.forEach(p => p?.handle && person.set(p.handle, p))
  const family = new Map()
  families.forEach(f => f?.handle && family.set(f.handle, f))
  const known = handle => (person.has(handle) ? handle : null)
  const parents = handle => {
    const f = family.get(person.get(handle)?.parent_family_list?.[0])
    return [f?.father_handle, f?.mother_handle].filter(
      (h, i, all) => h && known(h) && all.indexOf(h) === i
    )
  }
  const families_ = handle =>
    (person.get(handle)?.family_list ?? [])
      .map(h => family.get(h))
      .filter(Boolean)
  const kidsOf = handle =>
    families_(handle).flatMap(f =>
      (f.child_ref_list ?? []).map(c => c?.ref).filter(known)
    )
  const spousesOf = handle =>
    families_(handle)
      .flatMap(f => [f.father_handle, f.mother_handle])
      .filter(h => h && h !== handle && known(h))
  const cached = fn => {
    const memo = new Map()
    return handle => {
      if (!memo.has(handle)) memo.set(handle, fn(handle))
      return memo.get(handle)
    }
  }
  return {
    person,
    family,
    parents: cached(parents),
    children: cached(kidsOf),
    spouses: cached(spousesOf),
  }
}

// A person near `start`: up through the parents, then down from each
// ancestor, so that brothers, sisters, aunts, uncles and cousins count. The
// husbands and wives of these relatives follow half a step further away.
function nearby(graph, start, spouseSide) {
  const best = new Map()
  const consider = (handle, up, down, spouse) => {
    const dist = up + down + (spouse ? 0.5 : 0)
    const old = best.get(handle)
    if (!old || dist < old.dist || (dist === old.dist && up < old.up)) {
      best.set(handle, {handle, up, down, dist, spouse, spouseSide})
    }
  }
  const ancestors = new Map([[start, 0]])
  let level = [start]
  for (let up = 1; up <= UP_LIMIT; up += 1) {
    level = level
      .flatMap(graph.parents)
      .filter((h, i, all) => !ancestors.has(h) && all.indexOf(h) === i)
    level.forEach(h => ancestors.set(h, up))
  }
  ancestors.forEach((up, ancestor) => {
    const reached = new Set([ancestor])
    let row = [ancestor]
    consider(ancestor, up, 0, false)
    for (let down = 1; down <= DOWN_LIMIT; down += 1) {
      row = row
        .flatMap(graph.children)
        .filter(h => !reached.has(h) && reached.add(h))
      row.forEach(h => consider(h, up, down, false))
    }
  })
  const blood = [...best.values()]
  blood.forEach(({handle, up, down}) => {
    if (handle === start) return
    graph.spouses(handle).forEach(h => consider(h, up, down, true))
  })
  return [...best.values()].sort(
    (a, b) =>
      a.dist - b.dist ||
      a.up - b.up ||
      (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0)
  )
}

// Everyone below the reader or below a husband or wife of the reader, and
// their husbands and wives. Children are found from both sides: the
// families of the parent, the families that name the parent, and every
// parent family of the child.
function descendantsOf(graph, people, families, me) {
  const kids = new Map()
  const add = (parent, child) => {
    if (!parent || !child) return
    if (!kids.has(parent)) kids.set(parent, new Set())
    kids.get(parent).add(child)
  }
  const married = new Map()
  const marry = (a, b) => {
    if (!a || !b || a === b) return
    if (!married.has(a)) married.set(a, new Set())
    married.get(a).add(b)
  }
  const family = new Map()
  families.forEach(f => f?.handle && family.set(f.handle, f))
  const link = f => {
    ;[f.father_handle, f.mother_handle].forEach(parent =>
      (f.child_ref_list ?? []).forEach(c => add(parent, c?.ref))
    )
    marry(f.father_handle, f.mother_handle)
    marry(f.mother_handle, f.father_handle)
  }
  families.forEach(f => f && link(f))
  people.forEach(p => {
    if (!p?.handle) return
    ;(p.parent_family_list ?? []).forEach(h => {
      const f = family.get(h)
      if (!f) return
      add(f.father_handle, p.handle)
      add(f.mother_handle, p.handle)
    })
  })
  const spouses = handle =>
    [...(married.get(handle) ?? [])].filter(h => graph.person.has(h))
  const roots = [me, ...spouses(me)]
  const rootSet = new Set(roots)
  const below = new Set()
  let row = roots
  while (row.length > 0) {
    row = row
      .flatMap(h => [...(kids.get(h) ?? [])])
      .filter(h => graph.person.has(h) && !rootSet.has(h) && !below.has(h))
      .filter(h => below.add(h))
  }
  const all = new Set(below)
  below.forEach(h => spouses(h).forEach(s => !rootSet.has(s) && all.add(s)))
  return all
}

// The descendants who died: nothing that includes them meets the reader
const lostAmong = (graph, below) =>
  new Set(
    [...below].filter(
      h =>
        Number.isInteger(graph.person.get(h)?.death_ref_index) &&
        graph.person.get(h).death_ref_index >= 0
    )
  )

// Whether a story includes one of the lost: as a person, or as a parent or a
// child in a family of the story. A family that is not known may hold any, and
// so may a story without anybody: the server drops those it cannot find.
function includesLost(graph, lost) {
  const inFamily = new Set()
  lost.forEach(h => {
    const {family_list: own, parent_family_list: parents} = graph.person.get(h)
    ;[...(own ?? []), ...(parents ?? [])].forEach(f => inFamily.add(f))
  })
  graph.family.forEach((f, handle) => {
    const children = (f.child_ref_list ?? []).map(c => c?.ref)
    if ([f.father_handle, f.mother_handle, ...children].some(h => lost.has(h)))
      inFamily.add(handle)
  })
  return event => {
    if (!lost.size) return false
    const named = storyPeople(event)
    const families = (event?.profile?.participants?.families ?? []).map(
      f => f?.family?.handle ?? f?.handle
    )
    return (
      named.length + families.length === 0 ||
      named.some(h => lost.has(h)) ||
      families.some(h => !graph.family.has(h) || inFamily.has(h))
    )
  }
}

// The same rule for a page without the rest of the Home. A reader that is not
// in these lists is an error: nobody can tell then whom they lost.
export function lostStories({people, families, me}) {
  const graph = buildGraph(people, families)
  if (!graph.person.has(me)) throw new Error('reader not in the tree')
  return includesLost(
    graph,
    lostAmong(graph, descendantsOf(graph, people, families, me))
  )
}

// ---- stories -----------------------------------------------------------

const storyPeople = event =>
  (event?.profile?.participants?.people ?? []).map(
    p => p?.person?.handle ?? p?.handle
  )

export function storyText(event) {
  const paragraphs = storyParagraphs(event?.extended?.notes)
  return paragraphs.length > 0
    ? paragraphs.join('\n\n')
    : (event?.description ?? '').trim()
}

const PAINFUL = new RegExp(
  `\\b(?:${[
    'murder(?:s|ed|er|ers|ing)?',
    'suicid(?:e|es|al)',
    'rap(?:e|es|ed|ing|ist|ists)',
    'molest(?:s|ed|ing|er|ers|ation)?',
    'abus(?:e|es|ed|ing|er|ers|ive)',
    'lynch(?:es|ed|ing)?',
    'massacre(?:s|d)?',
    'executions?',
    'hanged',
    'stillborn',
    'miscarriages?',
    'miscarried',
  ].join('|')})\\b`,
  'i'
)

export const isPainful = event =>
  PAINFUL.test(`${event?.description ?? ''}\n${storyText(event)}`)

const ABBREVIATIONS = new Set(['st', 'mr', 'mrs', 'ms', 'dr'])
const space = ch => /\s/u.test(ch)

// Where a sentence ends: after . ! or ? and what closes a quote, before a
// space or the end. "St.", "Mr." and initials end nothing.
function sentenceEnds(chars) {
  const ends = []
  chars.forEach((ch, i) => {
    if (!'.!?'.includes(ch)) return
    let end = i + 1
    while (end < chars.length && '"\'”’)]'.includes(chars[end])) end += 1
    if (end < chars.length && !space(chars[end])) return
    if (ch === '.') {
      const word =
        chars
          .slice(0, i)
          .join('')
          .match(/([A-Za-z]+)$/)?.[1] ?? ''
      if (ABBREVIATIONS.has(word.toLowerCase())) return
      if (word.length === 1 && word === word.toUpperCase()) return
    }
    ends.push(end)
  })
  return ends
}

export function storyExcerpt(text, limit = 220) {
  const chars = Array.from(
    String(text ?? '')
      .replace(/\s+/gu, ' ')
      .trim()
  )
  if (chars.length <= limit) return chars.join('')
  const end = sentenceEnds(chars)
    .filter(e => e > 80 && e <= limit)
    .pop()
  if (end) return chars.slice(0, end).join('')
  // leave room for the ellipsis
  let cut = limit - 1
  if (!space(chars[cut])) {
    const back = chars.slice(0, cut).findLastIndex(space)
    if (back > 0) cut = back
  }
  const head = chars
    .slice(0, cut)
    .join('')
    .replace(/[\s,;:–—-]+$/u, '')
  return `${head}…`
}

// ---- what is on offer ---------------------------------------------------

// How many people are below a person, each counted once, so that cousins who
// marry and loops count right
function descendantCounter(graph) {
  const memo = new Map()
  return handle => {
    if (!memo.has(handle)) {
      const seen = new Set([handle])
      const stack = [handle]
      while (stack.length > 0) {
        graph.children(stack.pop()).forEach(h => {
          if (!seen.has(h)) {
            seen.add(h)
            stack.push(h)
          }
        })
      }
      memo.set(handle, seen.size - 1)
    }
    return memo.get(handle)
  }
}

const byHandle = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/*
The pictures and stories of the reader's own family and of the wider tree.
`me` is the reader's person handle, or null. A picture is named by, and a story
face shows, only a person with a death on record (death_ref_index of 0 or more)
who is not the reader and not below the reader. Below means descendants and
stepchildren of the reader and of the reader's spouses, and their spouses. A
picture linked to a descendant who died is dropped entirely, and so is a story
that names one, in the own family and the wider tree alike, so a parent never
meets a child who died, even in a group photograph. A living descendant in a
group does not drop it. A picture with no allowed person is left out. Nothing
about the reader appears.
*/
export function deriveHome({people, families, stories, media, me, tags}) {
  const empty = () => ({
    own: {pictures: [], stories: []},
    wider: {pictures: [], stories: []},
  })
  const homeTag = tags?.home ?? null
  const leadTag = tags?.lead ?? null
  if (!homeTag) return empty()
  const graph = buildGraph(people ?? [], families ?? [])
  const tagged = new Map()
  ;(media ?? []).forEach(m => {
    if (m?.handle && /^image\//.test(m.mime ?? '') && hasTag(m, homeTag)) {
      tagged.set(m.handle, m)
    }
  })
  const links = new Map()
  graph.person.forEach(({handle, media_list: refs}) =>
    new Set((refs ?? []).map(r => r?.ref)).forEach(m => {
      if (tagged.has(m)) links.set(m, [...(links.get(m) ?? []), handle])
    })
  )

  // a reader that is not in the tree is not an unlinked reader
  if (me && !graph.person.has(me)) return empty()
  const reader = me || null
  const below = reader
    ? descendantsOf(graph, people ?? [], families ?? [], reader)
    : new Set()
  // a descendant who died: no picture or story that includes them appears
  const lost = lostAmong(graph, below)
  const isLost = includesLost(graph, lost)
  links.forEach((handles, m) => {
    if (handles.some(h => lost.has(h))) {
      links.delete(m)
      tagged.delete(m)
    }
  })
  // only a person with a death on record gives a picture or a face
  const shows = h =>
    h !== reader &&
    !below.has(h) &&
    Number.isInteger(graph.person.get(h)?.death_ref_index) &&
    graph.person.get(h).death_ref_index >= 0
  const order = []
  if (reader) {
    const placed = new Set()
    const blocks = [reader, ...graph.spouses(reader)]
    blocks.forEach((start, i) => {
      nearby(graph, start, i > 0).forEach(entry => {
        if (placed.has(entry.handle)) return
        placed.add(entry.handle)
        order.push(entry)
      })
    })
  }
  const rank = new Map(order.map((entry, i) => [entry.handle, i]))

  const picture = (handle, mediaHandle, entry) => {
    const m = tagged.get(mediaHandle)
    const ref = graph.person
      .get(handle)
      .media_list.find(r => r.ref === mediaHandle)
    const descendant = below.has(handle)
    return {
      media: mediaHandle,
      checksum: m.checksum,
      mime: m.mime,
      person: handle,
      rect: Array.isArray(ref.rect) ? ref.rect : null,
      lead: hasTag(m, leadTag) && !descendant,
      up: entry ? entry.up : null,
      spouseSide: entry ? entry.spouseSide : false,
      others: links.get(mediaHandle).length - 1,
      ...(entry &&
      entry.up > 0 &&
      entry.down === 0 &&
      !entry.spouse &&
      !entry.spouseSide
        ? {ancestor: true}
        : {}),
      ...(descendant ? {descendant: true} : {}),
    }
  }

  const own = {pictures: [], stories: []}
  const wider = {pictures: [], stories: []}
  const claimed = new Set()
  order.forEach(entry => {
    if (!shows(entry.handle)) return
    ;(graph.person.get(entry.handle).media_list ?? []).forEach(({ref}) => {
      if (!tagged.has(ref) || claimed.has(ref)) return
      claimed.add(ref)
      own.pictures.push(picture(entry.handle, ref, entry))
    })
  })

  const count = descendantCounter(graph)
  const score = handle => (handle === reader ? -1 : count(handle))
  const rest = []
  links.forEach((handles, mediaHandle) => {
    if (claimed.has(mediaHandle)) return
    const candidates = handles.filter(shows)
    if (candidates.length === 0) return
    const [first] = candidates
      .map(h => [h, score(h)])
      .sort((a, b) => b[1] - a[1] || byHandle(a[0], b[0]))
    rest.push({handle: first[0], media: mediaHandle, score: first[1]})
  })
  rest
    .sort(
      (a, b) =>
        b.score - a.score ||
        byHandle(a.handle, b.handle) ||
        byHandle(a.media, b.media)
    )
    .forEach(({handle, media: m}) =>
      wider.pictures.push(picture(handle, m, null))
    )

  // A face for a story card: a picture with a rect for the person, else one
  // of them alone, a lead picture first. A group photograph with no rect
  // gives no face.
  const hasRect = r => Array.isArray(r?.rect) && r.rect.length === 4
  const face = handle => {
    if (!shows(handle)) return null
    const refs = (graph.person.get(handle).media_list ?? []).filter(r =>
      tagged.has(r?.ref)
    )
    const alone = r => links.get(r.ref).length === 1
    const ref =
      refs.find(hasRect) ??
      refs.find(r => alone(r) && hasTag(tagged.get(r.ref), leadTag)) ??
      refs.find(alone)
    if (!ref) return null
    const {checksum, mime} = tagged.get(ref.ref)
    return {
      media: ref.ref,
      checksum,
      mime,
      rect: hasRect(ref) ? ref.rect : null,
    }
  }
  const staged = []
  ;(stories ?? []).forEach(event => {
    if (!event?.handle || !hasTag(event, homeTag)) return
    if (!storyText(event) || isPainful(event)) return
    if (isLost(event)) return
    const handles = [
      ...new Set(storyPeople(event).filter(h => graph.person.has(h))),
    ]
    if (handles.length === 0) return
    const faces = {}
    handles.forEach(h => {
      const f = face(h)
      if (f) faces[h] = f
    })
    const story = {event, people: handles, faces}
    const near = Math.min(...handles.map(h => rank.get(h) ?? Infinity))
    if (near < Infinity) {
      staged.push({story, own: true, key: near})
    } else {
      staged.push({
        story,
        own: false,
        key: -Math.max(...handles.map(score)),
      })
    }
  })
  staged
    .sort(
      (a, b) =>
        a.key - b.key || byHandle(a.story.event.handle, b.story.event.handle)
    )
    .forEach(({story, own: isOwn}) => (isOwn ? own : wider).stories.push(story))
  return {own, wider}
}

// ---- who can lead --------------------------------------------------------

const MODIFIERS = {
  none: 0,
  regular: 0,
  before: 1,
  after: 2,
  about: 3,
  range: 4,
  from: 5,
  to: 6,
  span: 7,
  fromto: 7,
  textonly: 8,
}
const BEFORE = 1
const AFTER = 2
const ABOUT = 3
const RANGE = 4
const FROM = 5
const TO = 6
const SPAN = 7

const daysIn = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate()
const first = ([d, m, y]) => y * 10000 + (m || 1) * 100 + (d || 1)
const last = ([d, m, y]) =>
  y * 10000 + (m || 12) * 100 + (d || daysIn(y, m || 12))

// The earliest and the latest day a date can mean, as 20240131 or null when
// that end is open or the date does not say.
function dateBounds(date) {
  if (!date || typeof date !== 'object') return null
  // only plain Gregorian dates: other calendars, dual dates and new-year
  // shifts count as unknown
  const {calendar, newyear} = date
  if (calendar !== undefined && calendar !== 0 && calendar !== 'Gregorian')
    return null
  if (newyear !== undefined && newyear !== 0) return null
  if (Array.isArray(date.dateval) && (date.dateval[3] || date.dateval[7]))
    return null
  let mod = date.modifier ?? 0
  if (typeof mod === 'string') mod = MODIFIERS[mod.toLowerCase()]
  const val = Array.isArray(date.dateval) ? date.dateval : null
  const part = at => {
    const [d, m, y] = val ? val.slice(at, at + 3) : [0, 0, date.year]
    return Number.isInteger(y) && y > 0
      ? [Number.isInteger(d) ? d : 0, Number.isInteger(m) ? m : 0, y]
      : null
  }
  const one = part(0)
  const two = [RANGE, SPAN].includes(mod) ? part(4) : null
  if (!one) return null
  let bounds
  if (mod === 0 || mod === ABOUT) bounds = [first(one), last(one)]
  else if (mod === BEFORE || mod === TO) bounds = [null, last(one)]
  else if (mod === AFTER || mod === FROM) bounds = [first(one), null]
  else if (mod === RANGE || mod === SPAN) {
    bounds = [first(one), two ? last(two) : null]
  } else return null
  // about, estimated and calculated dates can be a year off
  const fuzzy = mod === ABOUT || [1, 2].includes(date.quality)
  return fuzzy
    ? [
        bounds[0] === null ? null : bounds[0] - 10000,
        bounds[1] === null ? null : bounds[1] + 10000,
      ]
    : bounds
}

function eventAt(person, index) {
  if (!Number.isInteger(index) || index < 0) return null
  return person?.extended?.events?.[index] ?? null
}

// The day six calendar months after a day, as 20240131; 31 August is followed
// by 28 February, as the last day of the month
function sixMonthsAfter(key) {
  const year = Math.floor(key / 10000)
  const month = Math.floor(key / 100) % 100
  const day = key % 100
  const total = year * 12 + month - 1 + 6
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  return y * 10000 + m * 100 + Math.min(day, daysIn(y, m))
}

const todayKey = date =>
  date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()

// Died at 18 or older, at least six months ago. Raw birth and death events
// with years only: a date that leaves it open fails.
export function leadAllowed(person, today = new Date(), {bornBy} = {}) {
  const birth = eventAt(person, person?.birth_ref_index)
  const death = eventAt(person, person?.death_ref_index)
  if (!birth || !death) return false
  if (eventTypeKey(birth.type) && eventTypeKey(birth.type) !== 'Birth')
    return false
  if (eventTypeKey(death.type) && eventTypeKey(death.type) !== 'Death')
    return false
  const born = dateBounds(birth.date)
  const died = dateBounds(death.date)
  if (!born || !died || born[1] === null || died[0] === null) return false
  if (bornBy !== undefined && born[1] > bornBy * 10000 + 1231) return false
  if (died[1] === null || sixMonthsAfter(died[1]) > todayKey(today))
    return false
  return died[0] >= born[1] + 180000
}

const BURIAL = new Set(['Burial', 'Cremation'])

// A death or a burial on record, whatever the date
export function hasDied(person) {
  const death = eventAt(person, person?.death_ref_index)
  if (
    death &&
    (!eventTypeKey(death.type) || eventTypeKey(death.type) === 'Death')
  )
    return true
  if (person?.profile?.death?.date) return true
  return (person?.extended?.events ?? []).some(
    event =>
      BURIAL.has(eventTypeKey(event?.type)) ||
      eventTypeKey(event?.type) === 'Death'
  )
}

// ---- one visit -----------------------------------------------------------

const LEADS = 12
const PICTURES = 12
const STORIES = 3

const asSet = list => new Set(Array.isArray(list) ? list : [...(list ?? [])])

// Unseen first, in order, and the seen ones after them from the beginning
const unseenFirst = (list, seen, id) => [
  ...list.filter(item => !seen.has(id(item))),
  ...list.filter(item => seen.has(id(item))),
]

const oncePerPerson = list => {
  const people = new Set()
  return list.filter(({person}) => !people.has(person) && people.add(person))
}

// seen: the handles of readSeen, as arrays or sets. A person shows once in
// each list; the caller leaves out the lead's person among the pictures.
// deriveHome already leaves out the living and the reader's descendants.
export function pickVisit({own, wider}, seen) {
  const seenPictures = asSet(seen?.pictures)
  const seenStories = asSet(seen?.stories)
  const pictureId = p => p.media
  const storyId = s => s.event.handle
  const pick = list =>
    oncePerPerson(unseenFirst(list, seenPictures, pictureId)).slice(0, PICTURES)

  // Nothing from the wider family stands under "Your family"
  const picturesWider = own.pictures.length === 0
  const source = picturesWider ? wider : own
  const leads = oncePerPerson(
    unseenFirst(
      source.pictures.filter(p => p.lead),
      seenPictures,
      pictureId
    )
  ).slice(0, LEADS)
  const pictures = pick(source.pictures)

  const chosen = new Set()
  const stories = unseenFirst(own.stories, seenStories, storyId)
    .filter(s => !chosen.has(storyId(s)) && chosen.add(storyId(s)))
    .slice(0, STORIES)
  const storiesWider = unseenFirst(wider.stories, seenStories, storyId)
    .filter(s => !chosen.has(storyId(s)) && chosen.add(storyId(s)))
    .slice(0, STORIES - stories.length)
  return {leads, pictures, stories, storiesWider, picturesWider}
}

// ---- what was shown ------------------------------------------------------

const SEEN_KEY = 'grampsjs_personal_home_seen'
const SEEN_LIMIT = 200

function readAll() {
  try {
    const data = JSON.parse(localStorage.getItem(SEEN_KEY))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

const handles = list =>
  Array.isArray(list)
    ? list.filter(h => typeof h === 'string' && h).slice(-SEEN_LIMIT)
    : []

// The handles shown before, oldest first
export function readSeen(auth) {
  const mine = readAll()[joinAccountKey(auth)]
  return {pictures: handles(mine?.pictures), stories: handles(mine?.stories)}
}

const idOf = item =>
  typeof item === 'string'
    ? item
    : item?.media ?? item?.event?.handle ?? item?.handle

// Adds what a visit showed. Once all candidates of a kind have been seen, the
// older entries of that kind go, so the rotation starts over.
export function addSeen(auth, {pictures, stories, all} = {}) {
  const now = readSeen(auth)
  const merge = (kind, shown) => {
    const added = (shown ?? [])
      .map(idOf)
      .filter(h => typeof h === 'string' && h)
    let list = [...now[kind].filter(h => !added.includes(h)), ...added]
    const candidates = (all?.[kind] ?? []).map(idOf)
    if (candidates.length > 0 && candidates.every(h => list.includes(h))) {
      list = [...new Set(added)]
    }
    return list.slice(-SEEN_LIMIT)
  }
  try {
    localStorage.setItem(
      SEEN_KEY,
      JSON.stringify({
        ...readAll(),
        [joinAccountKey(auth)]: {
          pictures: merge('pictures', pictures),
          stories: merge('stories', stories),
        },
      })
    )
  } catch {
    // a full or closed store only means that pictures may come back sooner
  }
}

export function clearSeen() {
  try {
    localStorage.removeItem(SEEN_KEY)
  } catch {
    // nothing to clear
  }
}

// ---- how a relative is called ----------------------------------------------

const RELATIONS = [
  ['Your father', 'Your mother'],
  ['Your grandfather', 'Your grandmother'],
  ['Your great-grandfather', 'Your great-grandmother'],
  ['Your great-great-grandfather', 'Your great-great-grandmother'],
]

// The English source string of an ancestor, for the caller to translate
export function relationKey(up, sex) {
  const pair = RELATIONS[up - 1]
  if (!pair || (sex !== 'M' && sex !== 'F')) return ''
  return pair[sex === 'M' ? 0 : 1]
}
