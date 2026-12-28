import {html} from 'lit'
import {displayDate} from './displayDate.js'

export const monthAlreadyKnown =
  'We already have this month and year. Add the day if you know it.'

export const birthDateVoteRefusal =
  "An admin or the person decides about a living relative's birth date."

// The person page leaves decisions to the review page. But a suggestion about
// one's own birth date is one's own to decide. Only admins can add a note.
export const deciding = ['accept', 'reject']
export const decidesOwnBirth = item =>
  !!item.actions?.includes('accept') && !item.actions.includes('note')

// The review card and the confirmation use the same two values from the item.
export function renderBirthDateWarning(item, translate) {
  return html`<p>
    <strong
      >${translate(
        'This replaces a full birth date with a less exact one.'
      )}</strong
    >
    <br />${translate('Current value')} · ${displayDate(item.current)}
    <br />${translate('Proposed value')} · ${displayDate(item.proposed)}
  </p>`
}
