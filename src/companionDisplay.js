import {css, html} from 'lit'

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
}

const states = {
  pending: 'Pending',
  tentative: 'Tentative',
  'validated-needs-review': 'Agreed, waiting for an admin',
  validated: 'Validated',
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

export const isOpenCompanionState = state =>
  ['pending', 'tentative', 'validated-needs-review'].includes(state)

export const companionKind = kind => kinds[kind] ?? 'Change'

export const parentRoles = {father: 'Father', mother: 'Mother'}

export const acceptConflictMessage =
  'The tree changed since this was suggested. Check it again, then press Accept.'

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
  const names = placement.children ?? []
  return html`
    <div class="companion-placement">
      <span>${translate(parentRoles[placement.slot])}</span>
      <h3>${translate('Is this also their parent?')}</h3>
      ${names.length
        ? html`<ul>
            ${names.map(
              name =>
                html`<li>${name?.trim() ? name : translate('Unknown')}</li>`
            )}
          </ul>`
        : ''}
    </div>
  `
}

export const canSuggestCompanionChange = ({auth, permissions}) =>
  !!auth && !!permissions?.canViewPrivate && !permissions.canEdit

export function companionAuthorName(author, translate) {
  const name = author?.display_name
  return (typeof name === 'string' && name.trim()) || translate('A relative')
}

export function companionErrorMessage(error, translate) {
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

export function renderCompanionState(item, translate) {
  return html`<span class="companion-state" data-state=${item.state}>
    ${translate(states[item.state] ?? 'Unknown')}
    ${item.parked ? html` · ${translate('Parked')}` : ''}
  </span>`
}

export function renderParkNotice(parked, translate) {
  if (!parked) return ''
  return html`<p class="park-notice">
    ${translate('Parked until %s', parked.until)} · ${parked.reason}
  </p>`
}

export const companionStyles = css`
  :host {
    --companion-border: var(--grampsjs-body-font-color-20);
    --companion-muted: var(--md-sys-color-on-surface-variant);
    --companion-surface: var(--md-sys-color-surface-container-low);
    --companion-accent: var(--md-sys-color-primary);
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
  md-filled-button,
  md-outlined-button,
  md-text-button {
    --md-filled-button-container-height: 44px;
    --md-outlined-button-container-height: 44px;
    --md-text-button-container-height: 44px;
  }
  md-filled-button {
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
  :focus-visible {
    outline: 2px solid var(--companion-accent);
    outline-offset: 2px;
  }
`
