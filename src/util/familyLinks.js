// Pure async helpers for linking people via family objects in the tree chart.
// Each function takes appState and the clicked person's full data object
// (including person.extended from the tree fetch).

import {toWritableObject} from '../util.js'
import {readSavedRecord, savedRecord} from '../recordSave.js'

async function putFamily(appState, family, update) {
  const url = `/api/families/${family.handle}`
  const payload = {_class: 'Family', ...toWritableObject(family), ...update}
  const result = await appState.apiPut(url, payload)
  if ('error' in result || family.record_version === undefined) return result
  const saved = savedRecord(result, family.handle) ?? {
    ...payload,
    record_version: undefined,
  }
  const current = await readSavedRecord(appState, url, saved)
  if (current.data?.record_version !== undefined) {
    Object.assign(family, current.data)
  }
  return result
}

// gender: 0 = Female → mother slot, 1 = Male → father slot
// Unknown/Other genders fall back to father slot.
function parentSlot(gender) {
  return gender === 0 ? 'mother_handle' : 'father_handle'
}

export async function linkParent(
  appState,
  personData,
  parentHandle,
  role,
  newFamilyHandle
) {
  const parentFamily = personData.extended?.primary_parent_family
  if (parentFamily?.handle) {
    const current = parentFamily[`${role}_handle`]
    if (current === parentHandle) return {}
    if (current) return {error: 'This parent is already set.'}
    return putFamily(appState, parentFamily, {
      [`${role}_handle`]: parentHandle,
    })
  }
  return appState.apiPost('/api/families/', {
    _class: 'Family',
    ...(newFamilyHandle ? {handle: newFamilyHandle} : {}),
    [`${role}_handle`]: parentHandle,
    child_ref_list: [{_class: 'ChildRef', ref: personData.handle}],
  })
}

export async function linkChild(
  appState,
  personData,
  childHandle,
  frel,
  mrel,
  newFamilyHandle
) {
  const childRef = {_class: 'ChildRef', ref: childHandle}
  if (frel) childRef.frel = frel
  if (mrel) childRef.mrel = mrel

  // If the person is already in exactly one family as a parent/spouse, add the
  // child to that family instead of creating a new one.
  const existingFamilies = personData.extended?.families ?? []
  if (existingFamilies.length === 1) {
    const family = existingFamilies[0]
    if (family.child_ref_list?.some(child => child.ref === childHandle))
      return {}
    return putFamily(appState, family, {
      child_ref_list: [...(family.child_ref_list ?? []), childRef],
    })
  }

  return appState.apiPost('/api/families/', {
    _class: 'Family',
    ...(newFamilyHandle ? {handle: newFamilyHandle} : {}),
    [parentSlot(personData.gender)]: personData.handle,
    child_ref_list: [childRef],
  })
}

export async function linkSpouse(
  appState,
  personData,
  spouseHandle,
  relType,
  newFamilyHandle
) {
  const slot = parentSlot(personData.gender)
  const otherSlot = slot === 'father_handle' ? 'mother_handle' : 'father_handle'
  const typeField = relType ? {type: relType} : {}

  // If the person has exactly one existing family with no spouse yet, add the
  // spouse there instead of creating a new family.
  const existingFamilies = personData.extended?.families ?? []
  if (existingFamilies.length === 1 && !existingFamilies[0][otherSlot]) {
    const family = existingFamilies[0]
    return putFamily(appState, family, {
      [otherSlot]: spouseHandle,
      ...typeField,
    })
  }

  return appState.apiPost('/api/families/', {
    _class: 'Family',
    ...(newFamilyHandle ? {handle: newFamilyHandle} : {}),
    [slot]: personData.handle,
    [otherSlot]: spouseHandle,
    ...typeField,
  })
}

// A retry uses the same target family chosen on the chart, even if the
// person's other families have changed since the dialog was opened.
export function chartLinkTarget(person, relationship) {
  if (relationship === 'father' || relationship === 'mother') {
    return person.extended?.primary_parent_family
  }
  const families = person.extended?.families ?? []
  if (families.length !== 1) return undefined
  const other =
    parentSlot(person.gender) === 'father_handle'
      ? 'mother_handle'
      : 'father_handle'
  return relationship === 'child' || !families[0][other]
    ? families[0]
    : undefined
}
