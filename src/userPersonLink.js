import {fetchList} from './paging.js'
import {mainPictureIndex} from './pictures.js'
import {apiVersionAtLeast} from './util.js'

// Linking user accounts to people is new in API 3.27.0.
export function supportsPersonLink(dbInfo) {
  return apiVersionAtLeast(dbInfo, 3, 27)
}

// The person picker searches the tree of the signed-in user, so only users of
// that tree can be linked here. Copied trees share handles, so a link of a
// user in another tree must not be looked up in this one either.
export function canLinkInTree(user, ownTree, isMulti) {
  return !!user && (!isMulti || (!!user.tree && user.tree === ownTree))
}

async function readLinkedPeople(appState, handles, keys) {
  const unique = [...new Set(handles.filter(Boolean))]
  if (unique.length === 0) {
    return {data: []}
  }
  return fetchList(
    appState.apiGet,
    `/api/people/?handles=${unique.join(',')}&keys=${keys}`,
    {background: true}
  )
}

// Returns the people with these handles, keyed by handle. People who don't
// exist or are hidden are left out.
export async function fetchLinkedPeople(
  appState,
  handles,
  keys = 'handle,gramps_id,primary_name'
) {
  const res = await readLinkedPeople(appState, handles, keys)
  if (!Array.isArray(res?.data)) {
    return {}
  }
  return Object.fromEntries(res.data.map(person => [person.handle, person]))
}

// The person_handle to send when saving a user: the new handle, null to remove
// the link, or undefined when the link did not change.
export function personHandleChange(before, after) {
  const old = before || null
  const value = after || null
  return old === value ? undefined : value
}

// The keys of the linked person of the signed-in user: the media list holds
// their picture.
export const LINKED_PERSON_KEYS =
  'handle,gramps_id,media_list,extended&extend=media_list'

let linkedPersonReads = new WeakMap()
window.addEventListener('db:changed', () => {
  linkedPersonReads = new WeakMap()
})

// Null means there is no visible link. Undefined leaves the link unresolved.
export function fetchLinkedPerson(appState) {
  const {apiGet, auth} = appState
  const session = auth?.session
  const pending = linkedPersonReads.get(apiGet)
  if (pending && pending.auth === auth && pending.session === session)
    return pending.promise

  const request = {auth, session}
  const current = () =>
    auth?.session === session && linkedPersonReads.get(apiGet) === request
  linkedPersonReads.set(apiGet, request)
  request.promise = readLinkedPerson(appState, current)
    .then(person => (current() ? person : undefined))
    .finally(() => {
      if (linkedPersonReads.get(apiGet) === request)
        linkedPersonReads.delete(apiGet)
    })
  return request.promise
}

async function readLinkedPerson(appState, current) {
  const res = await appState.apiGet('/api/users/-/', {background: true})
  if (!current() || !res?.data) return undefined
  const handle = res.data.person_handle
  if (!handle) return null
  const people = await readLinkedPeople(appState, [handle], LINKED_PERSON_KEYS)
  if (people.error) return undefined
  const person = people.data.find(row => row.handle === handle)
  if (!person) return null
  const {extended, media_list: refs, ...rest} = person
  if (!refs) return rest
  const main = refs[mainPictureIndex(refs, extended?.media)]
  return {...rest, media_list: main ? [main] : []}
}
