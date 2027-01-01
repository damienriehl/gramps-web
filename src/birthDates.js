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
