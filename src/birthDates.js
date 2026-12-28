import {eventTypeKey} from './mapFilters.js'
import {personProfileName} from './personName.js'
import {eventTitleFromProfile, intlLocale} from './util.js'

export const monthBirthDates = state =>
  state.dbInfo?.living_birth_dates_month === true

// Use the parts returned by the API. The sort value can stand for the
// first of the month even when the date itself has no day.
export const hasNoDay = date => (date?.dateval?.[0] ?? date?.day) === 0

export function birthDateNote(person, state) {
  if (!monthBirthDates(state) || !person.profile?.birth?.date) return ''
  const {extended, birth_ref_index: index} = person
  const date = extended?.events?.[index]?.date
  if (hasNoDay(date)) {
    const month = date.dateval?.[1] ?? date.month
    return month ? 'Relatives see month and year' : ''
  }
  if (!(date?.dateval?.[0] ?? date?.day)) return ''
  const handle = state.linkedPerson?.handle
  if (
    !handle ||
    state.identity?.verified_link === false ||
    person.profile.death?.date
  )
    return ''
  const spouses = state.dbInfo?.living_birth_dates_spouses === true
  if (handle === person.handle)
    return spouses
      ? 'Only you, your parents, your spouse and the family admins see the day.'
      : 'Only you, your parents and the family admins see the day.'
  const families = [
    extended.primary_parent_family,
    ...(extended.parent_families ?? []),
  ]
  const joins = family =>
    family?.father_handle === handle || family?.mother_handle === handle
  if (families.some(joins))
    return spouses
      ? 'Only parents, your child, a spouse and the family admins see the day.'
      : 'Only parents, your child and the family admins see the day.'
  return spouses && (extended.families ?? []).some(joins)
    ? 'Only you two, the parents and the family admins see the day.'
    : ''
}

function birthday(event, month, state) {
  const {date, profile} = event
  if (
    eventTypeKey(event.type) !== 'Birth' ||
    event.living === false ||
    !hasNoDay(date) ||
    (date.dateval?.[1] ?? date.month) !== month
  )
    return null
  const people = profile?.participants?.people ?? []
  const subjects = people.filter(
    ({role}) =>
      !role || role === 'Primary' || role === state.i18n.strings?.Primary
  )
  const living = subjects.filter(
    ({person}) =>
      person && person.living !== false && !person.dead && !person.death?.date
  )
  if (subjects.length && !living.length) return null
  const name = living
    .map(({person}) => personProfileName(person, {unnamed: ''}) || person.name)
    .filter(Boolean)
    .join(', ')
  return {event, name: name || eventTitleFromProfile(profile ?? {}, false)}
}

// Count all rows, even when none on this page belong in the list.
export async function anniversaryPages(
  state,
  url,
  isCurrent,
  select,
  limit = Infinity
) {
  const entries = new Map()
  let count = 0
  for (let page = 1; isCurrent(); page += 1) {
    const result = await state.apiGet(`${url}&page=${page}`, {background: true})
    if (!isCurrent()) return {data: []}
    if (result.error) return result
    count += result.data.length
    for (const event of result.data) {
      const entry = select(event)
      if (entry) entries.set(event.handle ?? event.gramps_id, entry)
    }
    // A server can return fewer than the requested page size.
    if (
      entries.size >= limit ||
      !result.data.length ||
      !(count < Number(result.total_count))
    )
      break
  }
  return {data: [...entries.values()]}
}

export async function birthdaysThisMonth(state, month, isCurrent) {
  const lang = state.i18n.lang || 'en'
  const url = `/api/events/?dates=*/${month}/*&profile=all&sort=gramps_id&locale=${lang}&pagesize=100`
  const result = await anniversaryPages(state, url, isCurrent, event =>
    birthday(event, month, state)
  )
  if (result.error) return result
  const collator = new Intl.Collator(intlLocale(lang))
  return result.data.sort((a, b) => collator.compare(a.name, b.name))
}
