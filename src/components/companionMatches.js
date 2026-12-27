import {html, css, nothing} from 'lit'
import {knownName, namesakeYears} from '../reviewCard.js'
import {mdiCheck} from '@mdi/js'
import './GrampsjsIcon.js'

export const matchStyles = css`
  .matches {
    display: grid;
    gap: 8px;
    margin: 0 0 16px;
    padding: 0;
    list-style: none;
  }

  .match {
    position: relative;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 2px 12px;
    min-height: 56px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 8px;
    padding: 10px 14px;
    cursor: pointer;
  }

  /* The whole card is the control. */
  .match input {
    appearance: none;
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }

  .match > span {
    grid-column: 1;
  }

  .match grampsjs-icon {
    grid-column: 2;
    grid-row: 1 / span 3;
  }

  .match:not(:has(input:checked)) grampsjs-icon {
    visibility: hidden;
  }

  .match:has(input:checked) {
    border-color: var(--md-sys-color-primary);
    background: var(--md-sys-color-primary-container);
    color: var(--md-sys-color-on-primary-container);
  }

  .match:has(input:focus-visible) {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  .match:has(input:disabled) {
    cursor: default;
  }

  .detail {
    font-size: 0.875rem;
  }

  .badge {
    justify-self: start;
    border-radius: 4px;
    padding: 2px 8px;
    background: var(--md-sys-color-primary);
    color: var(--md-sys-color-on-primary);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .add a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--md-sys-color-primary);
  }

  .add ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
`

export function renderMatch(host, person, details, enabled, listed = false) {
  const more = details
    .filter(Boolean)
    .reduce(
      (text, reason) =>
        text ? text + (text.endsWith('.') ? ' ' : ' · ') + reason : reason,
      ''
    )
  return renderChoice(host, person, {
    enabled,
    checked: host._person?.handle === person.handle,
    choose: () => host._choose(person),
    listed,
    more,
  })
}

// Show a family detail when possible. If it still leaves a tie, show the ID.
export function namesakeChoices(people, translate, links) {
  const choices = people.map(person => {
    const {
      parents = [],
      spouse,
      gramps_id: id,
    } = links?.get(person.handle) ?? {}
    return {
      ...person,
      name: knownName(person.name, translate),
      life: namesakeYears(person, translate),
      parents,
      spouse,
      gramps_id: person.gramps_id || id,
    }
  })
  return choices.map(person => {
    const tied = choices.some(
      other =>
        other !== person &&
        other.name === person.name &&
        other.life === person.life &&
        ((!person.parents.length && !person.spouse) ||
          (other.parents.join(' · ') === person.parents.join(' · ') &&
            other.spouse === person.spouse))
    )
    const detail = person.spouse && translate('Spouse: %s', person.spouse)
    const id = tied && translate('ID %s', person.gramps_id || person.handle)
    return {...person, detail: [detail, id].filter(Boolean).join(' · ')}
  })
}

export function renderChoice(
  host,
  person,
  {enabled, checked, choose, listed, more, life, group = 'match'}
) {
  return html`<li>
    <label class="match">
      ${listed
        ? html`<span class="badge"
            >${host._('Expected: matches your list')}</span
          >`
        : nothing}
      <span
        ><strong>${person.name || host._('Unknown')}</strong>${life
          ? ', ' + life
          : ' ' + (person.years ?? '')}</span
      >
      ${person.parents.length
        ? html`<span class="detail"
            >${host._(
              'Child of %s',
              person.parents.length === 2
                ? host._('%s and %s', ...person.parents)
                : person.parents[0]
            )}</span
          >`
        : nothing}
      ${more ? html`<span class="detail reasons">${more}</span>` : nothing}
      <input
        type="radio"
        name=${group}
        value=${person.handle}
        .checked=${checked}
        ?disabled=${!enabled}
        @change=${choose}
      />
      <grampsjs-icon
        aria-hidden="true"
        path=${mdiCheck}
        color="currentColor"
        width="20"
        height="20"
      ></grampsjs-icon>
    </label>
  </li>`
}

export function renderAddLink(host, person, relation, open, filled) {
  const labels = {
    child: 'Add as a child of %s',
    spouse: 'Add as the spouse of %s',
    parent: 'Add as a parent of %s',
  }
  const name = [person.name || host._('Unknown'), person.years]
    .filter(Boolean)
    .join(' ')
  if (filled)
    return html`<md-filled-button
      id="add-person"
      ?disabled=${host._busy}
      @click=${open}
      >${host._(labels[relation], name)}</md-filled-button
    >`
  return html`<a
    id=${open ? 'add-person' : nothing}
    href="/person/${encodeURIComponent(person.grampsId)}"
    @click=${open}
    >${host._(labels[relation] ?? 'View %s', name)}</a
  >`
}
