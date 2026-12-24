export const joinTokenPattern = /^[A-Za-z0-9_-]{43}$/
export const joinTextLimit = 500
export const minimumPasswordLength = 8
export const resendDelay = 10 * 60 * 1000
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
const anchorLimit = 12

export function guestAnchors(data) {
  const seen = new Set()
  const anchors = data.anchors.flatMap(anchor => {
    const {choice_id: id, name, gramps_id: grampsId} = anchor ?? {}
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
    return [{id, name, grampsId: typeof grampsId === 'string' ? grampsId : ''}]
  })
  return anchors.slice(0, anchorLimit)
}

// The same Auth instance can represent a new caller after a relogin.
export function joinAccountKey(auth) {
  const {sub, tree} = auth?.claims ?? {}
  return JSON.stringify([sub, tree])
}

export function isGuestIdentity(appState) {
  return appState.permissions?.canViewPrivate === false
}

export const verifiedEmail = value =>
  typeof value?.verified_email === 'string' ? value.verified_email : ''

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
  const {anchor} = value
  return {
    ...status,
    user_id: value.user_id,
    accountWaiting: value.account_waiting === true,
    verifiedEmail: verifiedEmail(value),
    name,
    text: typeof value.note === 'string' ? value.note : '',
    sharedBy: typeof value.shared_by === 'string' ? value.shared_by : '',
    actions: Array.isArray(value.actions)
      ? value.actions.filter(action => ['confirm', 'reject'].includes(action))
      : [],
    anchor:
      typeof anchor?.name === 'string' && anchor.name.trim()
        ? {
            name: anchor.name,
            handle: typeof anchor.handle === 'string' ? anchor.handle : '',
          }
        : null,
  }
}
