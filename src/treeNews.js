// Plain sentences about the latest changes to the tree. They say who and what
// kind of change, and name the person whose page changed. The server's news hold
// nothing of what a record says or said.

const ADDED = 0
const DELETED = 2

// The tree setting that names the accounts of programs and researchers, such as
// "companion-service = Family research, harvest"
export const TREE_CONFIG_NEWS_ACCOUNTS = 'frontend.newsAccounts'
export const DEFAULT_NEWS_ACCOUNTS = 'companion-service'
export const DEFAULT_NEWS_ACCOUNT_NAME = 'Family research'

// The setting as a map from the user name to the name in the news, which is
// undefined for the default name
export function parseNewsAccounts(setting) {
  const text = setting?.trim() ? setting : DEFAULT_NEWS_ACCOUNTS
  return new Map(
    text
      .split(/[,;\n]/)
      .map(entry => {
        const [account, ...name] = entry.split('=')
        return [account.trim().toLowerCase(), name.join('=').trim()]
      })
      .filter(([account]) => account)
  )
}

const BULK = 20

// Who made a change, as the news name them
export function newsAuthor(
  {applied, own, user, changes},
  accounts = parseNewsAccounts()
) {
  // made for a relative, by the service that applies their suggestions
  if (applied) return {}
  // an import from the command line has no user
  if (!user && changes?.length >= BULK) {
    return {research: DEFAULT_NEWS_ACCOUNT_NAME}
  }
  const account = user?.name?.toLowerCase()
  if (accounts.has(account)) {
    return {research: accounts.get(account) || DEFAULT_NEWS_ACCOUNT_NAME}
  }
  if (own) return {own: true}
  const name = user?.full_name?.trim()
  // a user name in place of a name says nothing to relatives
  return {name: name && name !== user.name ? name : undefined}
}

const handlesOf = (changes, name, type) =>
  changes
    .filter(
      change =>
        change.obj_class === name &&
        (type === undefined || change.trans_type === type)
    )
    .map(change => change.obj_handle)

// What a transaction did, from the most telling of its changes: the records that
// count, and the people whose pages show it. Added media can yield two kinds.
export function newsKind(changes = [], mediaTypes) {
  const find = (name, type) => handlesOf(changes, name, type)
  const people = find('Person')
  const added = find('Person', ADDED)
  if (added.length) return [{kind: 'person', records: added, people: added}]
  const removed = find('Person', DELETED)
  if (removed.length) return [{kind: 'removed', records: removed, people: []}]
  const media = find('Media', ADDED)
  if (media.length) {
    const recordsByKind = {photo: [], voice: []}
    for (const handle of media) {
      const mime = mediaTypes?.get(handle)
      const kind = mime?.toLowerCase().startsWith('audio/') ? 'voice' : 'photo'
      recordsByKind[kind].push(handle)
    }
    return Object.entries(recordsByKind)
      .filter(([, records]) => records.length)
      .map(([kind, records]) => ({kind, records, people}))
  }
  if (people.length) return [{kind: 'page', records: people, people}]
  for (const [kind, ...names] of [
    ['family', 'Family'],
    ['event', 'Event'],
    ['pictures', 'Media'],
    ['place', 'Place'],
    ['note', 'Note'],
    ['source', 'Source', 'Citation', 'Repository'],
  ]) {
    const records = names.flatMap(name => find(name))
    if (records.length) return [{kind, records, people: []}]
  }
  return []
}

// News only when there is no other
const QUIET = new Set(['place', 'note', 'source'])

const SENTENCES = {
  person: '%s added %s to the tree.',
  photo: '%s added a photo of %s.',
  voice: '%s added a voice clip of %s.',
  page: '%s updated the page of %s.',
}
const PLAIN = {
  person: '%s added a person to the tree.',
  removed: '%s removed a person from the tree.',
  photo: '%s added a photo.',
  voice: '%s added a voice clip.',
  page: "%s updated a person's page.",
  family: '%s updated a family.',
  event: '%s updated an event.',
  place: '%s updated a place.',
  note: '%s updated a note.',
  source: '%s updated a source.',
  pictures: '%s updated a picture.',
}
const MANY = {
  person: '%s added %s people.',
  removed: '%s removed %s people.',
  photo: '%s added %s photos.',
  voice: '%s added %s voice clips.',
  page: '%s updated the pages of %s people.',
  family: '%s updated %s families.',
  event: '%s updated %s events.',
  place: '%s updated %s places.',
  note: '%s updated %s notes.',
  source: '%s updated %s sources.',
  pictures: '%s updated %s pictures.',
}

// The reader's day of a transaction
const dayOf = ({timestamp}) => new Date(timestamp * 1000).toDateString()

// The news in the order of the history, newest first: what one author did of one
// kind on one day is one piece of news. The history is read in pages; without
// `complete`, there may be more of its oldest day than the counts say.
export function treeNews(
  transactions = [],
  {accounts, complete = true, mediaTypes} = {}
) {
  const groups = new Map()
  // people who are gone again, and those that an author added on a day
  const removed = new Set()
  const added = new Set()
  const read = transactions
    .filter(({undo}) => !undo)
    .flatMap(transaction =>
      newsKind(transaction.changes, mediaTypes).map(what => ({
        transaction,
        what,
        day: dayOf(transaction),
        author: newsAuthor(transaction, accounts),
      }))
    )
  for (const {what, day, author} of read) {
    if (what.kind === 'removed') what.records.forEach(h => removed.add(h))
    if (what.kind === 'person') {
      what.records.forEach(h => added.add(JSON.stringify([author, day, h])))
    }
  }
  const oldest = transactions.length ? dayOf(transactions.at(-1)) : ''
  for (const {transaction, what, day, author} of read) {
    const isTold = handle =>
      ['person', 'page'].includes(what.kind) &&
      (removed.has(handle) ||
        (what.kind === 'page' &&
          added.has(JSON.stringify([author, day, handle]))))
    const records = what.records.filter(handle => !isTold(handle))
    if (records.length) {
      const key = JSON.stringify([author, what.kind, day])
      if (!groups.has(key)) {
        groups.set(key, {
          kind: what.kind,
          author,
          timestamp: transaction.timestamp,
          day,
          records: new Set(),
          people: new Set(),
        })
      }
      const group = groups.get(key)
      records.forEach(handle => group.records.add(handle))
      what.people.forEach(handle => group.people.add(handle))
    }
  }
  const news = [...groups.values()].map(({records, people, day, ...item}) => ({
    ...item,
    count: records.size,
    // the one person it is about
    handle: people.size === 1 ? [...people][0] : undefined,
    partial: !complete && day === oldest,
  }))
  const telling = news.filter(({kind}) => !QUIET.has(kind))
  return telling.length ? telling : news
}

export function newsSentence(
  {kind, author, count = 1, partial},
  personName,
  translate,
  lang
) {
  const isMany = count > 1
  const who = author.own
    ? translate('You')
    : author.research
    ? translate(author.research)
    : author.name || translate(isMany ? 'Relatives' : 'A relative')
  if (isMany) {
    const number = count.toLocaleString(lang)
    return translate(
      MANY[kind],
      who,
      partial ? translate('more than %s', number) : number
    )
  }
  return personName && SENTENCES[kind]
    ? translate(SENTENCES[kind], who, personName)
    : translate(PLAIN[kind], who)
}
