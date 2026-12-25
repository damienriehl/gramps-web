import {joinAccountKey} from './companionJoin.js'

// What a relative typed or tapped on "Which one is you?", for this tab and this
// account alone, so that a reload, a wrong tap or a broken connection loses nothing.
const key = auth => `grampsjs:who-am-i:${joinAccountKey(auth)}`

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
