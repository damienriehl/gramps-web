import {joinAccountKey} from './companionJoin.js'

// What a relative typed or tapped on "Which one is you?", for this tab and this
// account alone, so that a reload, a wrong tap or a broken connection loses nothing.
const prefix = 'grampsjs:who-am-i:'
const key = auth => `${prefix}${joinAccountKey(auth)}`

export function readIdentityDraft(auth) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key(auth)))
    return draft && typeof draft === 'object' ? draft : {}
  } catch {
    return {}
  }
}

export function saveIdentityDraft(auth, draft) {
  try {
    sessionStorage.setItem(key(auth), JSON.stringify(draft))
  } catch {
    // The page works without it.
  }
}

export function clearIdentityDraft(auth) {
  try {
    sessionStorage.removeItem(key(auth))
  } catch {
    // Nothing was saved.
  }
}

// Somebody signed out, perhaps on a borrowed phone.
export function clearAllIdentityDrafts() {
  try {
    Object.keys(sessionStorage)
      .filter(name => name.startsWith(prefix))
      .forEach(name => sessionStorage.removeItem(name))
  } catch {
    // Nothing was saved.
  }
}
