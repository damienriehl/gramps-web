import {joinAccountKey} from './companionJoin.js'

export const MY_FAMILY = 'family'
export const EVERYONE = 'everyone'

export function ownFamilyPreferenceKey({auth}) {
  const claims = auth?.claims
  // A direct visit can render before the app has copied permissions from the
  // token. Use the same claim the API uses to distinguish a Guest.
  if (
    !claims?.sub ||
    claims.limited_scope ||
    !Array.isArray(claims.permissions) ||
    !claims.permissions.includes('ViewPrivate')
  ) {
    return null
  }
  return `grampsjs:own-family:${joinAccountKey(auth)}`
}

export function readOwnFamilyChoice(key) {
  if (!key) return null
  try {
    const choice = localStorage.getItem(key)
    return choice === MY_FAMILY || choice === EVERYONE ? choice : null
  } catch {
    return null
  }
}

export function rememberOwnFamilyChoice(key, choice) {
  try {
    localStorage.setItem(key, choice)
  } catch {
    // The current view can still use the choice if storage is unavailable.
  }
}
