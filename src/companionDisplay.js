import {css, html} from 'lit'
import {rateLimitBusy} from './api.js'
import {isGuestIdentity} from './companionJoin.js'

const verifiedLinkPending = Symbol('Verified link awaiting its handle')

export function companionGrant(appState) {
  const {auth, permissions, identity, linkedPerson} = appState
  const {sub, tree, permissions: claimsPermissions} = auth?.claims ?? {}
  const tokenPermissions = Array.isArray(claimsPermissions)
    ? claimsPermissions
    : []
  return [
    auth,
    auth?.session,
    sub,
    tree,
    permissions?.canViewPrivate,
    permissions?.canEdit,
    permissions?.canAdd,
    tokenPermissions.includes('ViewPrivate'),
    tokenPermissions.includes('EditObject'),
    tokenPermissions.includes('AddObject'),
    isGuestIdentity(appState),
    identity?.verified_link === false || linkedPerson === null
      ? null
      : linkedPerson?.handle ??
        (identity?.verified_link === true ? verifiedLinkPending : undefined),
  ]
}

const sameCompanionGrant = (previous, current) =>
  Boolean(previous && current.every((part, i) => part === previous[i]))

export const hasCompanionGrant = (appState, grant) =>
  sameCompanionGrant(grant, companionGrant(appState))

// An unresolved link can settle without changing the reader's access.
export function settlesCompanionLink(previous, current) {
  if (!previous) return false
  const previousLink = previous.at(-1)
  const link = current.at(-1)
  return (
    ((previousLink === undefined && link !== undefined) ||
      (previousLink === verifiedLinkPending && typeof link === 'string')) &&
    previous.slice(0, -1).every((part, i) => part === current[i])
  )
}

export function canKeepCompanionGrant(appState, previous) {
  const current = companionGrant(appState)
  return (
    sameCompanionGrant(previous, current) ||
    settlesCompanionLink(previous, current)
  )
}

export const isRecordUnavailable = ({error, errorDetail}) =>
  error === 'Not Found' || [401, 403, 404].includes(errorDetail?.status)

export const isAppliedCompanionResult = ({applied, item}) =>
  applied || ['applied', 'validated'].includes(item.state)

const kinds = {
  birth: 'Birth',
  death: 'Death',
  adoption: 'Adoption',
  marriage: 'Marriage',
  partner: 'Partner',
  parent: 'Parent',
  correction: 'Correction',
  identity: 'Identity claim',
  relationship_report: 'Relationship report',
  photo_report: 'Photo report',
  place_report: 'Place to match',
}

const states = {
  pending: 'Pending',
  tentative: '1 relative agrees. One more is needed.',
  'validated-needs-review': 'Agreed, waiting for an admin',
  validated: 'Validated',
  open: 'Waiting for an admin',
  done: 'Done',
  applied: 'Applied',
  rejected: 'Rejected',
  unapplicable: 'Cannot apply due to an invalid name',
  withdrawn: 'Withdrawn',
  reversed: 'Reversed',
  claimed: 'Pending',
}

const errors = {
  401: 'Sign in again to use suggestions.',
  403: 'You do not have access to this suggestion.',
  404: 'This suggestion is unavailable.',
  409: 'This suggestion changed. Review it before trying again.',
  422: 'Check the information you entered.',
}

export const isFirstSignInEvidence = text =>
  typeof text === 'string' &&
  text.trimStart().startsWith('First sign-in self-match')

export const isOpenCompanionState = state =>
  ['pending', 'tentative', 'validated-needs-review'].includes(state)

// A death that one relative entered alone. Others can still agree with it.
export const awaitsConfirmation = item => item?.awaiting_confirmation === true

export const renderAwaitingNotice = (item, translate) =>
  awaitsConfirmation(item)
    ? html`<p class="awaiting-notice">
        ${translate(
          'Guests see this after another relative agrees or an admin accepts it.'
        )}
      </p>`
    : ''

export const companionKind = kind => kinds[kind] ?? 'Change'

export const photoProblems = {
  wrong_person: 'Wrong person',
  wrong_caption: 'Wrong caption',
  hide: 'Hide this photo',
}

export const parentRoles = {father: 'Father', mother: 'Mother'}

const parentSuggestions = {
  mother: 'Suggested mother: %s',
  father: 'Suggested father: %s',
}

const parentImpacts = {
  mother: 'This would also be the mother of: %s.',
  father: 'This would also be the father of: %s.',
}

const placementGuidance = {
  mother:
    "If she is only this person's mother, press Cancel and explain it in a correction.",
  father:
    "If he is only this person's father, press Cancel and explain it in a correction.",
}

export const acceptConflictMessage =
  'The tree changed since this was suggested. Check it again, then press Accept.'

export const votesRestartMessage =
  'Earlier votes were for the old version, so they start again.'

export const adminReviewMessage =
  'An admin will review this before the tree changes.'

export const suggestionConfirmation = (applied, translate, adminReview) =>
  adminReview
    ? translate(adminReviewMessage)
    : translate(
        applied
          ? 'Thank you. The tree has been updated.'
          : 'Thank you. Your suggestion was sent. The tree changes when one other relative agrees, or when an admin accepts it.'
      )

function childName({name, birth_year: year}, translate) {
  if (!name?.trim()) return translate('Unknown')
  return year == null ? name : translate('%s (born %s)', name, year)
}

export function companionParentProposal(item, translate) {
  if (item.kind !== 'parent' || !Object.hasOwn(item, 'parent_role')) return ''
  return translate(
    parentSuggestions[item.parent_role] ?? 'Suggested parent: %s',
    item.proposed || translate('Unknown')
  )
}

export function renderCompanionParentImpact(item, translate) {
  if (item.kind !== 'parent' || !item.affects?.length) return ''
  return html`<span class="parent-impact">
    ${translate(
      parentImpacts[item.parent_role] ??
        'This would also be the parent of: %s.',
      item.affects.map(child => childName(child, translate)).join(', ')
    )}
  </span>`
}

export async function focusCompanionMessage(host, selector) {
  await host.updateComplete
  if (!host.isConnected || host.active === false) return
  const message = host.renderRoot.querySelector(selector)
  if (message) {
    message.scrollIntoView({block: 'nearest'})
    message.focus({preventScroll: true})
  }
}

export function companionPlacement(error) {
  const {placement} = error
  if (
    [409, 422].includes(error.status) &&
    placement?.token &&
    placement.family &&
    Object.hasOwn(parentRoles, placement.slot)
  ) {
    return placement
  }
  return null
}

export function renderCompanionPlacement(placement, translate) {
  const children =
    placement.children_detail ??
    (placement.children ?? []).map(name => ({name}))
  return html`
    <div class="companion-placement">
      <span>${translate(parentRoles[placement.slot])}</span>
      <h3>${translate('Is this also their parent?')}</h3>
      ${children.length
        ? html`<ul>
            ${children.map(
              child => html`<li>${childName(child, translate)}</li>`
            )}
          </ul>`
        : ''}
    </div>
  `
}

export function renderCompanionPlacementGuidance(placement, translate) {
  if (!placement?.children_detail) return ''
  return html`<p class="placement-guidance">
    ${translate(placementGuidance[placement.slot])}
  </p>`
}

export const canShowFamilyPicture = ({auth, permissions, companionFeatures}) =>
  !!auth && !!permissions?.canViewPrivate && companionFeatures?.picture === true

export const guardsFamilyPlacement = appState =>
  appState.companionFeatures?.placement === true

export const canAddAtPlacement = (appState, kind, family) =>
  guardsFamilyPlacement(appState) ||
  ((kind !== 'parent' || Boolean(family)) &&
    (!['birth', 'adoption'].includes(kind) || !family))

export const canSuggestCompanionChange = appState =>
  canShowFamilyPicture(appState) ||
  (!!appState.auth &&
    !!appState.permissions?.canViewPrivate &&
    !appState.permissions.canEdit)

const photoErrors = {
  not_close_family: 'Only close family can add photos of living relatives.',
  no_room:
    "There's no more room for photos right now. Please tell a family admin.",
  account_full:
    "You've used all the photo space for one account. Ask a family admin if you need more.",
  daily_limit: "You've added all the photos you can today.",
  review_limit:
    "Some of your photos are waiting for an admin. You can add more after they've been looked at.",
  too_large: 'Choose a photo up to 25 MB.',
  not_a_picture: 'We could not read this picture.',
  taken_down: 'This photo was taken down. Talk to a family admin.',
  cleaner_unavailable: 'We could not prepare this photo right now.',
  upload_conflict: 'Choose this photo again.',
  reference_kept:
    "This photo is still linked to this person in the family tree, so we couldn't remove it here. Ask a family admin.",
  invalid_input: 'Check the details and try again.',
  case_changed: 'Somebody else asked for this too. Please look again.',
  crop_changed:
    'Somebody changed this crop while you were working. Your new crop is still here. Save again to use yours.',
}

export function photoError(code, translate) {
  return translate(photoErrors[code] ?? 'We could not save this photo.')
}

export function photoResult(state, translate) {
  if (state === 'shown') return translate('On the page now')
  if (state === 'suggested')
    return translate('Waiting for one relative to agree')
  return translate('This photo has been taken down.')
}

export function companionAuthorName(author, translate) {
  const name = author?.display_name
  return (typeof name === 'string' && name.trim()) || translate('A relative')
}

export function companionErrorMessage(error, translate) {
  if (error.status === 429) return translate(rateLimitBusy)
  if (error.code === 'placement_changed')
    return translate('Reopen the form to check the family.')
  if (error.retryRequired) return translate('Try again')
  const fallback = translate(
    errors[error.status] ?? 'Could not reach the suggestion service. Try again.'
  )
  if (error.status === 422 && error.message) {
    return error.field
      ? translate('%s (%s)', error.message, error.field)
      : error.message
  }
  return fallback
}

// One agreement from before one was enough leaves the item open. The next one
// applies it.
const hasEnoughAgreements = ({state, agreements}) =>
  state === 'tentative' && agreements?.count >= agreements?.needed

export const companionStateLabel = item =>
  item.closed_reason === 'already_in_tree'
    ? 'Already in the tree'
    : hasEnoughAgreements(item)
    ? 'A relative agreed earlier. One more Agree puts it in the tree.'
    : states[item.state] ?? 'Unknown'

export function renderCompanionState(item, translate) {
  return html`<span class="companion-state" data-state=${item.state}>
    ${translate(companionStateLabel(item))}
    ${item.parked ? html` · ${translate('Parked')}` : ''}
  </span>`
}

export function renderParkNotice(parked, translate) {
  if (!parked) return ''
  return html`<p class="park-notice">
    ${translate('Parked until %s', parked.until)} · ${parked.reason}
  </p>`
}

// One-click choices with a 44 px target and readable selected text.
export const choiceChipStyles = css`
  md-filter-chip {
    --choice-text: var(--md-sys-color-on-surface);
    --choice-selected-text: var(--md-sys-color-on-primary-container);
    --md-filter-chip-container-height: 44px;
    --md-filter-chip-label-text-color: var(--choice-text);
    --md-filter-chip-focus-label-text-color: var(--choice-text);
    --md-filter-chip-hover-label-text-color: var(--choice-text);
    --md-filter-chip-pressed-label-text-color: var(--choice-text);
    --md-filter-chip-selected-container-color: var(
      --md-sys-color-primary-container
    );
    --md-filter-chip-selected-label-text-color: var(--choice-selected-text);
    --md-filter-chip-selected-focus-label-text-color: var(
      --choice-selected-text
    );
    --md-filter-chip-selected-hover-label-text-color: var(
      --choice-selected-text
    );
    --md-filter-chip-selected-pressed-label-text-color: var(
      --choice-selected-text
    );
    --md-filter-chip-selected-leading-icon-color: var(--choice-selected-text);
    --md-filter-chip-selected-focus-leading-icon-color: var(
      --choice-selected-text
    );
    --md-filter-chip-selected-hover-leading-icon-color: var(
      --choice-selected-text
    );
    --md-filter-chip-selected-pressed-leading-icon-color: var(
      --choice-selected-text
    );
    max-inline-size: 100%;
  }
  md-filter-chip::part(focus-ring) {
    --md-focus-ring-color: var(--companion-accent);
    --md-focus-ring-width: 3px;
  }
`

export const companionStyles = css`
  :host {
    --companion-border: var(--grampsjs-body-font-color-20);
    --companion-muted: var(--md-sys-color-on-surface-variant);
    --companion-surface: var(--md-sys-color-surface-container-low);
    --companion-accent: var(--md-sys-color-primary);
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .companion-state {
    display: inline-block;
    width: fit-content;
    padding: 2px 8px;
    border-radius: 12px;
    background: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container, inherit);
    font-size: 0.85em;
  }
  .companion-state[data-state='applied'],
  .companion-state[data-state='validated'] {
    background: var(--grampsjs-color-revision-added-background-green);
    color: inherit;
  }
  .park-notice {
    border-inline-start: 3px solid var(--companion-accent);
    padding-inline-start: 10px;
  }
  .companion-placement h3,
  .companion-placement ul {
    margin-block: 4px;
  }
  .companion-placement ul {
    padding-inline-start: 1.5em;
  }
  .parent-impact {
    display: block;
    margin-block: 4px 8px;
  }
  .placement-guidance {
    margin-block: 8px 0;
  }
  [tabindex='-1']:is([role='alert'], [role='status']):focus-visible {
    outline: 2px solid var(--companion-accent);
    outline-offset: 2px;
  }
  md-filled-button,
  md-outlined-button,
  md-text-button {
    --md-filled-button-container-height: 44px;
    --md-outlined-button-container-height: 44px;
    --md-text-button-container-height: 44px;
    min-inline-size: 44px;
    min-block-size: 44px;
    max-inline-size: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  md-outlined-button,
  grampsjs-form-select-object {
    --md-outlined-button-label-text-color: var(--md-sys-color-on-surface);
    --md-outlined-button-focus-label-text-color: var(--md-sys-color-on-surface);
    --md-outlined-button-hover-label-text-color: var(--md-sys-color-on-surface);
    --md-outlined-button-pressed-label-text-color: var(
      --md-sys-color-on-surface
    );
  }
  md-text-button {
    --md-text-button-leading-space: 12px;
    --md-text-button-trailing-space: 12px;
    --md-text-button-label-text-color: var(--md-sys-color-on-surface);
    --md-text-button-focus-label-text-color: var(--md-sys-color-on-surface);
    --md-text-button-hover-label-text-color: var(--md-sys-color-on-surface);
    --md-text-button-pressed-label-text-color: var(--md-sys-color-on-surface);
  }
  md-text-button:first-child {
    --md-text-button-leading-space: 0px;
  }
  md-filled-button,
  grampsjs-form-select-object[primary] {
    --companion-filled-text: var(--md-sys-color-primary-container);
    --md-filled-button-container-color: var(
      --md-sys-color-on-primary-container
    );
    --md-filled-button-label-text-color: var(--companion-filled-text);
    --md-filled-button-focus-label-text-color: var(--companion-filled-text);
    --md-filled-button-hover-label-text-color: var(--companion-filled-text);
    --md-filled-button-pressed-label-text-color: var(--companion-filled-text);
    --md-filled-button-hover-state-layer-color: var(--companion-filled-text);
    --md-filled-button-pressed-state-layer-color: var(--companion-filled-text);
  }
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation: none;
      transition: none;
      scroll-behavior: auto;
    }
  }
  :focus-visible {
    outline: 2px solid var(--companion-accent);
    outline-offset: 2px;
  }
`
