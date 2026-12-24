// Plain sentences about the latest changes to the tree, from its transaction
// history. They say who and what kind of change, and name the person whose page
// changed. The history also holds record numbers, source text and what relatives
// answered; none of that comes along.

const ADDED = 0
const DELETED = 2

// Changes made for relatives, by the service that applies their suggestions
const isApplied = description => /^ft-/.test(description ?? '')

// `own` is the reader, as {id, name}. The server names the user of a transaction
// by their ID or, in older versions, by their user name.
export function newsAuthor(transaction, own = {}) {
  const {user} = transaction.connection ?? {}
  if (isApplied(transaction.description)) return {}
  const isOwn =
    user?.id != null
      ? String(user.id) === String(own.id)
      : !!user?.name && user.name === own.name
  if (isOwn) return {own: true}
  return {name: user?.full_name?.trim() || undefined}
}

// What a transaction did, from the most telling of its changes
export function newsKind(changes = []) {
  const has = (name, type) =>
    changes.some(
      ({obj_class: objClass, trans_type: transType}) =>
        objClass === name && (type === undefined || transType === type)
    )
  const people = type =>
    changes
      .filter(
        change =>
          change.obj_class === 'Person' &&
          (type === undefined || change.trans_type === type)
      )
      .map(change => change.obj_handle)
  if (has('Person', ADDED)) return {kind: 'person', handles: people(ADDED)}
  if (has('Person', DELETED)) return {kind: 'removed', handles: []}
  if (has('Media', ADDED)) return {kind: 'photo', handles: people()}
  if (has('Person')) return {kind: 'page', handles: people()}
  if (has('Family')) return {kind: 'family', handles: []}
  if (has('Event')) return {kind: 'event', handles: []}
  if (has('Place')) return {kind: 'place', handles: []}
  if (has('Note')) return {kind: 'note', handles: []}
  if (has('Media')) return {kind: 'pictures', handles: []}
  return null
}

const SENTENCES = {
  person: '%s added %s to the tree.',
  photo: '%s added a photo of %s.',
  page: '%s updated the page of %s.',
}
const PLAIN = {
  person: '%s added a person to the tree.',
  removed: '%s removed a person from the tree.',
  photo: '%s added a photo.',
  page: "%s updated a person's page.",
  family: '%s updated a family.',
  event: '%s updated an event.',
  place: '%s updated a place.',
  note: '%s updated a note.',
  pictures: '%s updated a picture.',
}

// The news in the order of the history, newest first. Repeats of the same news
// show once, with the latest time.
export function treeNews(transactions = [], own = {}) {
  const news = []
  const seen = new Set()
  for (const transaction of transactions) {
    const what = transaction.undo ? null : newsKind(transaction.changes)
    if (what) {
      const author = newsAuthor(transaction, own)
      const [handle] = what.handles
      const key = JSON.stringify([author, what.kind, handle])
      if (!seen.has(key)) {
        seen.add(key)
        news.push({...what, author, handle, timestamp: transaction.timestamp})
      }
    }
  }
  return news
}

export function newsSentence({kind, author}, personName, translate) {
  const who = author.own
    ? translate('You')
    : author.name || translate('A relative')
  return personName && SENTENCES[kind]
    ? translate(SENTENCES[kind], who, personName)
    : translate(PLAIN[kind], who)
}
