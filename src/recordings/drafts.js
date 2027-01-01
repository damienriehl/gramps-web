import {paragraphText} from './transcript.js'

// Only the signed-in reader's changed drafts live beyond a card's lifetime.
const drafts = new Map()
let account
let owner

function warn(event) {
  event.preventDefault()
  event.returnValue = ''
}

export function draftAccount(auth) {
  account = auth?.claims?.sub || undefined
  // A render may see no subject before adoption. A no-argument call ends the session.
  if (!arguments.length || (account && account !== owner)) {
    drafts.clear()
    window.removeEventListener('beforeunload', warn)
    owner = account
  }
  return account
}

window.addEventListener('user:loggedout', () => draftAccount())

const key = (story, take) => JSON.stringify([story, take])

export function newDraft(story, take) {
  if (!account) return undefined
  const id = key(story, take.take)
  if (!drafts.has(id)) {
    const original = take.groups.length ? take.groups.map(paragraphText) : ['']
    drafts.set(id, {
      account,
      story,
      take,
      original,
      values: [...original],
      editors: new Set(),
    })
  }
  return drafts.get(id)
}

// Clean drafts are shared only while an editor is open. Only changes survive
// navigation or require the unload warning.
export function watchDraft(draft, editor) {
  draft.editors.add(editor)
  return () => {
    draft.editors.delete(editor)
    if (!draft.dirty && !draft.editors.size) {
      const id = key(draft.story, draft.take.take)
      if (drafts.get(id) === draft) drafts.delete(id)
    }
  }
}

export function draftFor(story, take) {
  const draft = drafts.get(key(story, take))
  return account && draft?.dirty ? draft : undefined
}

export function hasDraft(story) {
  if (!account) return false
  return [...drafts.values()].some(
    draft => draft.dirty && draft.story === story
  )
}

function warnIfChanged() {
  if ([...drafts.values()].some(draft => draft.dirty))
    window.addEventListener('beforeunload', warn)
  else window.removeEventListener('beforeunload', warn)
}

export function remember(draft, index, value) {
  if (draft.account !== account || draft.busy || draft.values[index] === value)
    return
  draft.uncertain = undefined
  draft.values[index] = value
  draft.dirty = draft.values.some((word, i) => word !== draft.original[i])
  warnIfChanged()
  draft.editors.forEach(editor => editor())
}

export function discard(draft, result) {
  const id = key(draft.story, draft.take.take)
  if (drafts.get(id) !== draft) return
  drafts.delete(id)
  warnIfChanged()
  draft.editors.forEach(editor => editor({result}))
}
