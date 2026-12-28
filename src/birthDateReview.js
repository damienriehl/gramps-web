import {html} from 'lit'
import {displayDate} from './displayDate.js'

export const monthAlreadyKnown =
  'We already have this month and year. Add the day if you know it.'

export const birthDateVoteRefusal =
  "An admin or the person decides about a living relative's birth date."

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
