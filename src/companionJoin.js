export const joinTokenPattern = /^[A-Za-z0-9_-]{43}$/
export const joinTextLimit = 500
export const minimumPasswordLength = 8
export const resendDelay = 2 * 60 * 1000
export const textLength = value => [...value].length
export const validJoinName = value =>
  Boolean(value) && textLength(value) <= 100 && !/\p{C}/u.test(value)
export const validJoinText = value =>
  textLength(value) <= joinTextLimit &&
  !/\p{Cc}/u.test(value.replace(/\n/g, ''))

const joinErrors = {
  401: 'Please sign in again.',
  403: "This action isn't available.",
  404: "This action isn't available.",
  409: 'This request changed. Refresh.',
  413: 'Shorten your entry.',
}

export function joinErrorMessage(error) {
  if (error.status === 429) {
    return error.code === 'mail_limit'
      ? "We've reached today's email limit. Please try tomorrow."
      : 'Too many attempts. Please try later.'
  }
  if (error.code === 'account_enabled') {
    return 'This account was turned on outside the queue. It is off again. Refresh and decide.'
  }
  if (error.status === 422) {
    return "We couldn't submit this request. Review your entry or write it in."
  }
  return (
    joinErrors[error.status] ??
    (error instanceof TypeError
      ? 'Please reconnect and try again.'
      : 'Service unavailable. Try later.')
  )
}

export function guestClaimStatus(value) {
  if (
    typeof value?.id !== 'string' ||
    !value.id ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    ![
      'draft',
      'open',
      'approving',
      'withdrawn',
      'rejected',
      'confirmed',
    ].includes(value.state)
  )
    return null
  const {id, version, state} = value
  return {id, version, state}
}

// What the bar tells a Guest, by the state of their claim. These lines must
// not depend on the page.
export const guestClaimLabels = {
  browsing: "You're seeing relatives who have passed away.",
  open: 'Waiting for a family admin to confirm you.',
  rejected: "We couldn't confirm your request. You can try again.",
  confirmed: 'Identity confirmed. Sign in again for Member access.',
  upgraded: 'You now have full access.',
}

// The server allows as many. The form shows every one of them at once.
const anchorLimit = 40

function offered(rows, seen) {
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    const {choice_id: id, name, gramps_id: grampsId} = row ?? {}
    if (
      typeof id !== 'string' ||
      !id ||
      seen.has(id) ||
      typeof name !== 'string' ||
      !name.trim()
    ) {
      return []
    }
    seen.add(id)
    const card = {
      id,
      name,
      grampsId: typeof grampsId === 'string' ? grampsId : '',
    }
    return [{row, card}]
  })
}

// The ancestors on offer. Each brings the children whose family can be a
// branch. The server leaves out what this Guest cannot open and says nothing
// about it, so nothing here may count or explain a gap.
export function guestAnchors(data) {
  if (!Array.isArray(data?.anchors)) throw new TypeError('No ancestors')
  const seen = new Set()
  const anchors = offered(data.anchors, seen).map(({row, card}) => ({
    ...card,
    side: typeof row.side === 'string' ? row.side : '',
    branches: [],
  }))
  offered(data.branches, seen).forEach(({row, card}) => {
    anchors
      .filter(({id}) => Array.isArray(row.parents) && row.parents.includes(id))
      .forEach(({branches}) => branches.push(card))
  })
  return anchors.slice(0, anchorLimit)
}

// One group for each side of the family, in the server's order. Ancestors
// without a side come last.
export function anchorsBySide(anchors) {
  const sides = [...new Set(anchors.map(({side}) => side))]
  return sides
    .sort((one, other) => !one - !other)
    .map(side => ({
      side: side || (sides.length > 1 ? 'Other ancestors' : ''),
      named: Boolean(side),
      anchors: anchors.filter(anchor => anchor.side === side),
    }))
}

// Always offered beside a couple's children, and always in the same words
export const branchAnswers = {
  other: 'Another child',
  unsure: "I'm not sure",
}
export const branchQuestion = "Which of their children is your family's branch?"

// A pick on the home page fills in the form later. It holds two opaque IDs.
const startKey = auth => `grampsjs:start:${joinAccountKey(auth)}`

export function rememberStart(auth, start) {
  sessionStorage.setItem(startKey(auth), JSON.stringify(start))
}

export function rememberedStart(auth, anchors) {
  try {
    const {choice, branch} = JSON.parse(sessionStorage.getItem(startKey(auth)))
    const anchor = anchors.find(({id}) => id === choice)
    if (!anchor) return null
    const known =
      Object.hasOwn(branchAnswers, branch) ||
      anchor.branches.some(({id}) => id === branch)
    return {choice, branch: known && anchor.branches.length ? branch : ''}
  } catch {
    return null
  }
}

// The same Auth instance can represent a new caller after a relogin.
export function joinAccountKey(auth) {
  const {sub, tree} = auth?.claims ?? {}
  return JSON.stringify([sub, tree])
}

export function isGuestIdentity(appState) {
  if (appState.identity?.paused && appState.identity.confirmed) return false
  return appState.permissions?.canViewPrivate === false
}

export const verifiedEmail = value =>
  typeof value?.verified_email === 'string' ? value.verified_email : ''

const texts = values =>
  (Array.isArray(values) ? values : []).filter(
    value => typeof value === 'string' && value.trim()
  )

function suggestedPerson(value) {
  const {handle, name, years, gramps_id: grampsId, parents} = value ?? {}
  return typeof handle === 'string' && handle
    ? {
        handle,
        name: typeof name === 'string' ? name : '',
        years: typeof years === 'string' ? years : '',
        grampsId: typeof grampsId === 'string' ? grampsId : '',
        parents: texts(parents),
      }
    : null
}

function expectedPerson(value) {
  const person = suggestedPerson(value?.person)
  return (
    person && {
      person,
      branch: typeof value.branch === 'string' ? value.branch : '',
      taken: value.taken === true,
    }
  )
}

// Why the server suggests a record. Unknown codes are left out.
export const suggestionReasons = {
  name: 'Same first name.',
  nickname: 'Nickname fits',
  similar_name: 'Similar name',
  married_name: 'Married name fits',
  branch: 'In the chosen branch',
  ancestor: 'Descends from the chosen ancestor',
  married_in: 'Married into the family',
  relatives: 'Fits the family they named.',
}

export function reviewerSuggestions(data) {
  if (!Array.isArray(data?.suggestions)) throw new TypeError('No suggestions')
  return {
    people: data.suggestions.flatMap(value => {
      const person = suggestedPerson(value?.person)
      return person
        ? [
            {
              person,
              taken: value.taken === true,
              reasons: texts(value.reasons).filter(reason =>
                Object.hasOwn(suggestionReasons, reason)
              ),
            },
          ]
        : []
    }),
    relatives: (Array.isArray(data.relatives) ? data.relatives : []).flatMap(
      value => {
        const person = suggestedPerson(value?.person)
        return person?.grampsId ? [{person, relation: value.relation}] : []
      }
    ),
  }
}

export function reviewerGuestClaim(value) {
  const status = guestClaimStatus(value)
  const name = value?.name
  if (
    !status ||
    !['open', 'approving'].includes(status.state) ||
    typeof value.user_id !== 'string' ||
    !value.user_id ||
    typeof name !== 'string' ||
    !name.trim()
  ) {
    return null
  }
  const {anchor, branch} = value
  return {
    ...status,
    user_id: value.user_id,
    accountWaiting: value.account_waiting === true,
    verifiedEmail: verifiedEmail(value),
    name,
    text: typeof value.note === 'string' ? value.note : '',
    sharedBy: typeof value.shared_by === 'string' ? value.shared_by : '',
    relativesSay: Array.isArray(value.relatives_say)
      ? value.relatives_say.filter(
          said =>
            typeof said?.name === 'string' &&
            ['yes', 'no'].includes(said.answer)
        )
      : [],
    relativesNotAsked: value.relatives_not_asked === true,
    actions: Array.isArray(value.actions)
      ? value.actions.filter(action => ['confirm', 'reject'].includes(action))
      : [],
    anchor:
      typeof anchor?.name === 'string' && anchor.name.trim()
        ? {
            name: anchor.name,
            handle: typeof anchor.handle === 'string' ? anchor.handle : '',
            parents: texts(anchor.parents),
          }
        : null,
    branch: Object.hasOwn(branchAnswers, branch ?? '') ? branch : '',
    expected: expectedPerson(value.expected),
  }
}

// What a person reads who waits for an admin, after sign-up and at sign-in
export const waitingMessage =
  "We'll confirm you, usually the same day. We'll email you as soon as you're in."

// The same while the family link lets relatives in at once
export const soonMessage =
  "We're setting up your account. We'll email you as soon as it's ready."
