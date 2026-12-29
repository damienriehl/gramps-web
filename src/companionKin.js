import {isOpenCompanionState} from './companionDisplay.js'

export const invitesKinConfirmation = item =>
  ['death', 'parent'].includes(item.kind) &&
  !item.mine &&
  item.actions?.includes('agree') &&
  (item.awaiting_confirmation || isOpenCompanionState(item.state))

const roles = ['father', 'mother']
const relatives = (family, role) => family[`${role}_handle`]
const childRef = (family, handle) =>
  family.child_ref_list?.find(ref => ref.ref === handle)
const childOf = (ref, role) => {
  const raw = ref?.[role === 'father' ? 'frel' : 'mrel']
  const value = raw?.string || raw?.value || raw
  return [1, 2, 'birth', 'adopted', 'adoptive'].includes(
    typeof value === 'string' ? value.trim().toLowerCase() : value
  )
}
const parentFamilies = person => person.extended?.parent_families ?? []
const parentsOf = person =>
  new Set(
    parentFamilies(person).flatMap(family =>
      roles
        .filter(role => childOf(childRef(family, person.handle), role))
        .map(role => relatives(family, role))
        .filter(Boolean)
    )
  )
const parentlessMember = ref =>
  ref &&
  (roles.every(role => childOf(ref, role)) ||
    ref.citation_list?.some(citation =>
      /^ftc-sibling-[0-9a-f]{32}$/.test(citation)
    ))
const siblings = (person, relative) => {
  const parents = parentsOf(person)
  if ([...parentsOf(relative)].some(parent => parents.has(parent))) return true
  return parentFamilies(person).some(
    family =>
      roles.every(role => !relatives(family, role)) &&
      parentlessMember(childRef(family, person.handle)) &&
      parentlessMember(childRef(family, relative.handle)) &&
      parentFamilies(relative).some(other => other.handle === family.handle)
  )
}

export async function isCloseKin(subject, readerHandle, {apiGet}) {
  if (!readerHandle || subject.handle === readerHandle) return false
  const parents = parentsOf(subject)
  if (parents.has(readerHandle)) return true
  if (
    (subject.extended?.families ?? []).some(family =>
      roles.some(
        role =>
          relatives(family, role) === subject.handle &&
          (roles.some(other => relatives(family, other) === readerHandle) ||
            childOf(childRef(family, readerHandle), role))
      )
    )
  )
    return true

  const read = async handle => {
    const {data} = await apiGet(
      `/api/people/${encodeURIComponent(handle)}?extend=parent_family_list`,
      {background: true}
    )
    return data?.handle === handle ? data : null
  }
  const reader = await read(readerHandle)
  if (!reader) return false
  if (parentsOf(reader).has(subject.handle) || siblings(reader, subject))
    return true
  // A sibling's child also falls within the companion's close-kin circle.
  const candidates = await Promise.all([...parents].map(read))
  return candidates.some(
    parent =>
      parent && parent.handle !== readerHandle && siblings(reader, parent)
  )
}
