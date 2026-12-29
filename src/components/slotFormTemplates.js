import {html} from 'lit'
import {live} from 'lit/directives/live.js'

import {focusCompanionMessage} from '../companionDisplay.js'
import {splitName} from '../nameSplit.js'
import {personName} from '../personName.js'
import {NEW_PARENT, ONE_PARENT} from './GrampsjsCompanionSuggest.js'

export const sourceSentences = {
  'I was there': 'I was there.',
  'Family story': 'I know from a family story.',
  'A document': 'I know from a document.',
  'A photo': 'I know from a photo.',
  Other: 'I know another way.',
}

export const correctionLabels = {
  name: 'Fix %s’s name',
  'birth.date': 'Fix %s’s birthday',
  'birth.place': 'Fix where %s was born',
  'death.date': 'When did %s die?',
}

function fullName(form, other = false) {
  const [full, given, surname] = other
    ? ['otherFullName', 'otherGiven', 'otherSurname']
    : ['fullName', 'given', 'surname']
  const edited = `${full}Edited`
  if (form._kept(edited))
    return html`<div class="names">
      ${form._textField(given, 'First name')}
      ${form._textField(surname, 'Last name')}
    </div>`
  const typed = form._kept(full) ?? ''
  const split = splitName(typed)
  return html`
    <md-outlined-text-field
      name=${full}
      label=${form._('Full name')}
      .value=${live(typed)}
      ?disabled=${form._busy}
      ?error=${form._invalid === `[name="${full}"]`}
      required
    ></md-outlined-text-field>
    <div class="controls">
      <span aria-live="polite">
        ${form._(
          'First name: %s · Last name: %s',
          split.first_name,
          split.surname
        )}
      </span>
      <md-text-button
        type="button"
        ?disabled=${form._busy || !typed.trim()}
        @click=${() => {
          form._keep(given, split.first_name)
          form._keep(surname, split.surname)
          form._keep(edited, true)
          focusCompanionMessage(form, `[name="${given}"]`)
        }}
        >${form._('Change')}</md-text-button
      >
    </div>
  `
}

export function renderChildRow(form) {
  return html`
    ${fullName(form)} ${form._textField('date', 'Birth year (if you know)')}
  `
}

function child(form) {
  return html`
    ${fullName(form)} ${form._renderDate(false, 'Born')}
    ${form.slot.family
      ? form._renderChoice(
          'parentAlone',
          ONE_PARENT,
          form._('Only %s is the parent', form._firstName),
          form._childFamily === ONE_PARENT,
          () => {
            form._family =
              form._childFamily === ONE_PARENT ? form.slot.family : ONE_PARENT
            form._draftChanged()
          }
        )
      : form._select(
          'family',
          'Who is the other parent?',
          form._otherParentOptions,
          form._childFamily,
          value => {
            form._family = value
          },
          {chipsOnly: true}
        )}
    ${form._childFamily === NEW_PARENT
      ? html`
          <fieldset>
            <legend class="lead">${form._('Other parent')}</legend>
            ${fullName(form, true)}
            <div
              class="controls"
              role="group"
              aria-label=${form._('Other parent')}
            >
              ${form._renderRoleChips(form._newParentRole, role => {
                form._otherRole = role
              })}
            </div>
          </fieldset>
        `
      : ''}
  `
}

function sibling(form) {
  return html`
    ${fullName(form)} ${form._renderDate(false, 'Born')}
    ${form._hasParents
      ? form._select(
          'shared',
          'Same mother and father as %s?',
          [
            ['both', 'Yes'],
            ['mother', 'Only the same mother'],
            ['father', 'Only the same father'],
            ['unsure', 'I’m not sure'],
          ],
          form._shared,
          value => form._keep('shared', value),
          {labelArgs: [form._firstName]}
        )
      : ''}
  `
}

function partner(form) {
  const existing = form._spouseMode === 'existing'
  return html`
    ${form._select(
      'spouseMode',
      'Partner',
      [
        ['new', 'New person'],
        ['existing', 'Someone in the tree'],
      ],
      form._spouseMode,
      value => {
        form._spouseMode = value
        form._spouse = null
      }
    )}
    ${existing
      ? form._renderPicker('person', 'Choose a partner', form._spouse)
      : fullName(form)}
    ${!existing && form._matches?.length
      ? html`
          <fieldset>
            <legend>${form._('Is this the same person?')}</legend>
            <div class="controls">
              ${form._matches.map(
                person => html`
                  <button
                    class="slot-choice"
                    type="button"
                    ?disabled=${form._busy}
                    @click=${() => {
                      form._draftChanged()
                      form._spouseMode = 'existing'
                      form._spouse = {handle: person.handle, object: person}
                    }}
                  >
                    ${personName(person)}
                  </button>
                `
              )}
            </div>
          </fieldset>
        `
      : ''}
    ${existing
      ? ''
      : html`${form._renderDate(false)}
        ${form._renderPicker('place', 'Add a place', form._place)}`}
  `
}

function correction(form) {
  if (form.slot.gap === 'birth_year')
    return form._renderDate(true, 'Birth year')
  if (form._target === 'birth.date') return form._renderDate(true, 'Birthday')
  return form._renderCorrectionValue()
}

const templates = {
  birth: child,
  sibling,
  parent: fullName,
  marriage: partner,
  correction,
  death: form => html`
    ${form._renderDate(false, 'Date, if you know it')}
    ${form._renderPicker('place', 'Place, if you know it', form._place)}
  `,
}

export const renderSlotFields = form => templates[form._kind](form)
