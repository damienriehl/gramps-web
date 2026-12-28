import {paragraphText} from './transcript.js'

// Only the signed-in reader's changed drafts live beyond a card's lifetime.
const drafts = new Map()
let account

function warn(event) {
  event.preventDefault()
  event.returnValue = ''
}

export function draftAccount(auth) {
  const next = auth?.claims?.sub
  if (next !== account) {
    drafts.clear()
    window.removeEventListener('beforeunload', warn)
    account = next
  }
  return account
}

window.addEventListener('user:loggedout', () => draftAccount())

export function newDraft(story, take) {
  const original = take.groups.length ? take.groups.map(paragraphText) : ['']
  return {account, story, take, original, values: [...original]}
}

const key = (story, take) => JSON.stringify([story, take])

export function draftFor(story, take) {
  return drafts.get(key(story, take))
}

export function hasDraft(story) {
  return [...drafts.values()].some(draft => draft.story === story)
}

export function remember(draft, index, value) {
  if (draft.account !== account) return
  draft.values[index] = value
  if (draft.values.every((word, i) => word === draft.original[i])) {
    discard(draft)
    return
  }
  drafts.set(key(draft.story, draft.take.take), draft)
  window.addEventListener('beforeunload', warn)
}

export function discard(draft) {
  const id = key(draft.story, draft.take.take)
  if (drafts.get(id) !== draft) return
  drafts.delete(id)
  if (!drafts.size) window.removeEventListener('beforeunload', warn)
}
