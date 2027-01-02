import {joinAccountKey} from './companionJoin.js'

function sessionDrafts(prefix, accountKey = account => account) {
  const key = account => prefix + accountKey(account)
  return {
    read(account) {
      try {
        const draft = JSON.parse(sessionStorage.getItem(key(account)))
        return draft && typeof draft === 'object' ? draft : {}
      } catch {
        return {}
      }
    },
    save(account, draft) {
      try {
        sessionStorage.setItem(key(account), JSON.stringify(draft))
      } catch {
        // The page works without it.
      }
    },
    clear(account) {
      try {
        sessionStorage.removeItem(key(account))
      } catch {
        // Nothing was saved.
      }
    },
    clearAll() {
      try {
        Object.keys(sessionStorage)
          .filter(name => name.startsWith(prefix))
          .forEach(name => sessionStorage.removeItem(name))
      } catch {
        // Nothing was saved.
      }
    },
  }
}

// What a relative typed or tapped on "Which one is you?", for this tab and this
// account alone, so that a reload, a wrong tap or a broken connection loses nothing.
export const {
  read: readIdentityDraft,
  save: saveIdentityDraft,
  clear: clearIdentityDraft,
  clearAll: clearAllIdentityDrafts,
} = sessionDrafts('grampsjs:who-am-i:', joinAccountKey)
export const openQuestionDrafts = sessionDrafts('grampsjs:open-questions:')
