import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/chips/filter-chip.js'
import '@material/web/select/outlined-select.js'
import '@material/web/select/select-option.js'
import '@material/web/checkbox/checkbox.js'
import '@material/web/textfield/outlined-text-field.js'

import {monthAlreadyKnown} from '../birthDateReview.js'
import {monthBirthDates} from '../birthDates.js'
import {renderSaveQuestion} from '../lessExactSave.js'
import {
  CompanionError,
  companionAction,
  companionRequest,
} from '../companionApi.js'
import {
  adminReviewMessage,
  canAddAtPlacement,
  canShowFamilyPicture,
  canSuggestCompanionChange,
  choiceChipStyles,
  companionErrorMessage,
  companionPlacement,
  companionStyles,
  focusCompanionMessage,
  guardsFamilyPlacement,
  parentRoles,
  renderCompanionPlacement,
  renderCompanionPlacementGuidance,
  isAppliedCompanionResult,
  renderCompanionState,
  suggestionConfirmation,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {readFamilyDate} from '../familyDates.js'
import {personProfileName} from '../personName.js'
import {
  knownName,
  namedRelative,
  namedRelatives,
  namesakeName,
} from '../reviewCard.js'
import {fireEvent, makeHandle, objectDescription} from '../util.js'
import {matchStyles, namesakeChoices, renderChoice} from './companionMatches.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsFormSelectObject.js'

export function renderPersonSuggestion(appState, person, introduction) {
  return html`<grampsjs-companion-suggest
    .appState=${appState}
    .person=${person}
    .introduction=${introduction}
  ></grampsjs-companion-suggest>`
}

const kindLabels = {
  birth: 'Add a child',
  death: 'Death',
  marriage: 'Marriage',
  correction: 'Correction',
  parent: 'Add a parent',
}
// How a child's other parent is named without a family that the tree has.
export const ONE_PARENT = 'one-parent'
export const NEW_PARENT = 'new-parent'

const dateRefusals = {
  impossible:
    'This date does not exist. Check the day, the month and the year.',
  future: 'This date has not come yet. Check the year.',
  unreadable:
    'We cannot read this date. Write it like June 14, 2019 or about 1932.',
}

const outcomes = {
  admin: adminReviewMessage,
  applied: 'This is added right away.',
  votes: 'One other relative needs to agree, or an admin accepts it.',
  manyVotes: '%s other relatives need to agree, or an admin accepts it.',
  unknown:
    'Some changes are added right away. Others wait until one other relative agrees or an admin accepts them.',
}

const factLabels = {birth: 'Birth', death: 'Death', marriage: 'Marriage'}

// Whom a kind of change is about. Values typed about one person never appear
// in the fields for another.
const subjects = {
  birth: 'child',
  marriage: 'spouse',
  parent: 'parent',
  sibling: 'sibling',
}
// These belong to one fact of the person, such as the birth.
const factFields = ['date', 'dateChecked', 'dateAsWritten', 'place']

export class GrampsjsCompanionSuggest extends GrampsjsAppStateMixin(
  LitElement
) {
  static get properties() {
    return {
      person: {attribute: false},
      introduction: {attribute: false},
      _open: {state: true},
      _kind: {state: true},
      _parentRole: {state: true},
      _placement: {state: true},
      _question: {state: true},
      _outstanding: {state: true},
      _target: {state: true},
      _family: {state: true},
      _invalid: {state: true},
      _spouseMode: {state: true},
      _spouse: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _dateError: {state: true},
      _lessExact: {state: true},
      _result: {state: true},
      _confirmation: {state: true},
      _actionSuccess: {state: true},
      _otherRole: {state: true},
      _typed: {state: true},
      _outcome: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      choiceChipStyles,
      matchStyles,
      css`
        :host {
          display: block;
          margin-block: 8px;
        }
        #suggest[hidden] {
          display: none;
        }
        form {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          /* A field's label sits on its border, so the gap grows with the text. */
          gap: 0.75rem;
          margin-block: 8px;
          padding: 12px;
          max-width: 42rem;
          border: 1px solid var(--companion-border);
          border-radius: 8px;
          background: var(--companion-surface);
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        .draft {
          display: contents;
        }
        #namesake-question {
          display: grid;
          gap: 8px;
          border-inline-start: 3px solid var(--companion-accent);
          padding-inline-start: 10px;
        }
        #namesake-question p {
          margin: 0;
        }
        .answers.parent-step {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          justify-items: start;
        }
        .answers md-outlined-button,
        .answers md-text-button {
          text-wrap: wrap;
          text-align: center;
        }
        .choice-field {
          display: grid;
          gap: 4px;
        }
        .lead {
          font-weight: 600;
          margin: 0;
        }
        .adopted {
          display: flex;
          align-items: center;
          min-height: 44px;
        }
        md-checkbox {
          margin: 13px;
        }
        md-outlined-select,
        md-outlined-text-field {
          width: 100%;
          min-width: 0;
        }
        md-outlined-text-field {
          --md-outlined-text-field-supporting-text-color: var(
            --md-sys-color-on-surface-variant
          );
        }
        grampsjs-form-select-object {
          --md-outlined-button-container-height: 44px;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
          margin: 0;
        }
        .names {
          display: grid;
          grid-template-columns: repeat(
            auto-fit,
            minmax(min(100%, 14rem), 1fr)
          );
          gap: 0.75rem;
        }
        .hint,
        .reading,
        .outcome {
          margin: 0;
        }
        .hint {
          color: var(--md-sys-color-on-surface-variant);
          font-size: 0.875em;
        }
        .reading {
          padding-inline-start: 10px;
          border-inline-start: 3px solid var(--companion-accent);
        }
        .reading.refused {
          border-inline-start-color: var(--md-sys-color-error);
        }
        .reading md-filter-chip {
          margin-block-start: 6px;
        }
        .outcome {
          padding: 10px 12px;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
          background: var(--md-sys-color-surface);
        }
        fieldset {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 0.75rem;
          margin: 0;
          padding: 0;
          border: 0;
          min-width: 0;
        }
        legend {
          padding: 0;
          margin-block-end: 6px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._open = false
    this._kind = 'correction'
    this._target = 'name'
    this._typed = {}
    this._spouseMode = 'existing'
    this._spouse = null
    this._busy = false
    this._error = ''
    this._result = null
    this._pendingSubmissions = new Map()
    this._outcome = 'unknown'
    this._resetFields()
  }

  _resetFields() {
    // what the relative typed, so another kind of change does not lose it
    this._typed = {}
    this._spouse = null
    this._family = null
    this._otherRole = undefined
  }

  _typedKey(name) {
    const parts = [this.person?.handle, subjects[this._kind] ?? 'self']
    if (factFields.includes(name) && !subjects[this._kind]) {
      const fact =
        this._kind === 'correction' ? this._target.split('.')[0] : this._kind
      parts.push(fact)
      if (fact === 'marriage')
        parts.push(this._selectedFamily(this._marriages) ?? '')
    }
    return [...parts, name].join(' ')
  }

  _kept(name) {
    return this._typed[this._typedKey(name)]
  }

  _keep(name, value) {
    this._typed = {...this._typed, [this._typedKey(name)]: value}
  }

  get _place() {
    return this._kept('place') ?? null
  }

  get _date() {
    return this._kept('date') ?? ''
  }

  get _canSend() {
    return (
      canSuggestCompanionChange(this.appState) ||
      Boolean(
        this.introduction &&
          this.appState.auth &&
          this.appState.permissions?.canEdit &&
          this.person?.handle === this.introduction.relative?.handle
      )
    )
  }

  willUpdate(changed) {
    if (
      changed.has('person') &&
      changed.get('person')?.handle &&
      changed.get('person').handle !== this.person?.handle
    )
      this._clearDraft()
    if (changed.has('introduction') && this.introduction) {
      this._question = null
      const kinds = {
        mother: 'birth',
        father: 'birth',
        son: 'parent',
        daughter: 'parent',
        husband: 'marriage',
        wife: 'marriage',
      }
      this._kind = kinds[this.introduction.relation]
      this._capturePlacement()
      this._spouseMode = 'new'
      this._open = true
      const {name, birth_year: year} = this.introduction
      const parts = name.trim().split(/\s+/)
      this._keep('surname', parts.length > 1 ? parts.pop() : '')
      this._keep('given', parts.join(' '))
      this._keep('source', this._('%s said so when signing in.', name))
      if (this._kind === 'birth' && year != null)
        this._keep('date', String(year))
    }
  }

  updated(changed) {
    super.updated?.(changed)
    this._loadOutcome()
  }

  // Ask what sending would do as soon as the choices settle it, because the
  // answer depends on who is asking and on everybody the change touches.
  async _loadOutcome() {
    if (this._outstanding) return
    const draft =
      this._open &&
      this.person?.handle &&
      this._canSend &&
      this._placementAvailable
        ? this._outcomeDraft()
        : null
    const key = draft && JSON.stringify(draft)
    const {auth} = this.appState
    if (key === this._outcomeKey && auth === this._outcomeAuth) return
    this._outcomeKey = key
    this._outcomeAuth = auth
    const request = {}
    this._outcomeRequest = request
    this._receiveOutcome()
    this._outcome = 'unknown'
    if (!draft) return
    try {
      const {
        outcome,
        needed,
        admin_review: adminReview,
        checks,
      } = await companionRequest(auth, '/items/outcome', {
        method: 'POST',
        body: draft,
      })
      if (
        !this.isConnected ||
        request !== this._outcomeRequest ||
        auth !== this.appState.auth
      )
        return
      this._receiveOutcome(checks)
      this._votesNeeded = needed ?? 1
      if (adminReview) this._outcome = 'admin'
      else if (
        ['applied', 'votes'].includes(outcome) &&
        (outcome !== 'applied' ||
          !subjects[this._kind] ||
          draft.name ||
          draft.spouse ||
          draft.proposed?.sibling)
      )
        this._outcome = outcome
    } catch {
      // The general sentence stays. Sending does not depend on this answer.
    }
  }

  _receiveOutcome() {}

  _renderOutcomeDetails() {
    return nothing
  }

  _outcomeDraft() {
    const marriage =
      this._kind === 'correction' && this._target.startsWith('marriage.')
    const spouse = this._kind === 'marriage' && this._spouse?.handle
    const family = marriage
      ? this._selectedFamily(this._marriages)
      : this._kind === 'parent'
      ? this._parentFamily
      : this._kind === 'birth' && this._selectedChildFamily
    const proposed = (given, surname) => {
      const name = {
        first_name: this._kept(given)?.trim() ?? '',
        surname: this._kept(surname)?.trim() ?? '',
      }
      return name.first_name || name.surname ? name : undefined
    }
    const name = subjects[this._kind] && !spouse && proposed('given', 'surname')
    const other =
      this._kind === 'birth' &&
      this._childFamily === NEW_PARENT &&
      proposed('otherGiven', 'otherSurname')
    return {
      ...(name && {name}),
      ...(other && {other_parent_name: other}),
      kind:
        this._kind === 'birth' && this._kept('adopted')
          ? 'adoption'
          : this._kind,
      person: this.person.handle,
      ...(this._kind === 'correction' && {field: this._target}),
      ...(family && {family}),
      ...(spouse && {spouse}),
      ...(this._place?.text && !this._linksPartner && {place_text: true}),
    }
  }

  get _families() {
    return (this.person?.profile?.families ?? []).filter(
      family => family.handle
    )
  }

  get _marriages() {
    return this._families.filter(family => this._hasFact(family.marriage))
  }

  _hasFact(fact) {
    return fact && Object.keys(fact).length > 0
  }

  render() {
    if (!this.person?.handle || !this._canSend) return ''
    const open = this._open
    if (this.introduction)
      return open
        ? this._renderForm()
        : html`<md-text-button @click=${this._close}>
            ${this._('Cancel')}
          </md-text-button>`
    return html`
      ${renderSaveQuestion(this._.bind(this), this._lessExact)}
      <md-filled-button
        id="suggest"
        aria-expanded=${open}
        aria-controls="suggestion-form"
        ?hidden=${open}
        @click=${this._start}
      >
        ${this._('Suggest a change')}
      </md-filled-button>
      ${open ? this._renderForm() : ''}
      ${this._result
        ? html`
            <p id="suggestion-state">
              ${this._result.item.state === 'pending'
                ? this._('Pending suggestion')
                : renderCompanionState(this._result.item, this._.bind(this))}
            </p>
            ${this._result.item.mine &&
            this._result.item.actions.includes('undo')
              ? html`
                  <grampsjs-companion-actions
                    .item=${this._result.item}
                    .allowed=${['undo']}
                    .externalSuccess=${true}
                    .appState=${this.appState}
                    @companion:item-updated=${this._updateResult}
                    @companion:item-conflict=${this._undoConflict}
                  ></grampsjs-companion-actions>
                `
              : ''}
            ${!this._open && this._error
              ? html`<p id="suggestion-error" role="alert" tabindex="-1">
                  ${this._error}
                </p>`
              : ''}
          `
        : ''}
      ${this._confirmation
        ? html`
            <p id="suggestion-confirmation" role="status" tabindex="-1">
              ${this._confirmation}
            </p>
            <md-text-button
              id="dismiss-confirmation"
              @click=${this._dismissConfirmation}
            >
              ${this._('Dismiss')}
            </md-text-button>
          `
        : ''}
      ${this._actionSuccess
        ? html`<p id="suggestion-action-success" role="status" tabindex="-1">
            ${this._actionSuccess}
          </p>`
        : ''}
    `
  }

  _renderForm() {
    const recovering = this._outstanding?.needsRecovery
    return html`
      <form id="suggestion-form" novalidate @submit=${this._submit}>
        <div
          class="draft"
          ?inert=${Boolean(this._question || this._outstanding)}
          @input=${this._onInput}
          @change=${this._onChange}
        >
          ${this._renderDraftFields()}
        </div>
        ${this._error
          ? html`<p
              id="suggestion-error"
              role="alert"
              aria-label=${this._attentionLabel ?? nothing}
              aria-describedby=${this._attentionLabel
                ? 'suggestion-error-text'
                : nothing}
              tabindex="-1"
            >
              <span id="suggestion-error-text">${this._error}</span>
            </p>`
          : ''}
        ${this._placement
          ? html`<div id="shared-family" role="status" tabindex="-1">
              ${renderCompanionPlacement(
                this._placement.placement,
                this._.bind(this)
              )}
            </div>`
          : ''}
        ${this._showOutcome &&
        this._placementAvailable &&
        !this._question &&
        (!this.introduction || this._outcome === 'admin')
          ? html`<p class="outcome" id="outcome" role="status">
              ${this._outcome === 'votes' && this._votesNeeded > 1
                ? this._(outcomes.manyVotes, this._votesNeeded)
                : this._(outcomes[this._outcome])}
              ${this._place?.text &&
              !this._linksPartner &&
              this._outcome === 'applied'
                ? this._('An admin will check the place.')
                : ''}
            </p>`
          : nothing}
        ${this._placementAvailable
          ? nothing
          : html`<p role="status">
              ${this._('This suggestion is unavailable.')}
            </p>`}
        ${this._renderOutcomeDetails()}
        ${this._question && !recovering
          ? keyed(this._question.people, this._renderQuestion())
          : html`<div class="controls">
              ${recovering
                ? html`<md-filled-button
                    id="edit-draft"
                    type="button"
                    ?disabled=${this._submitDisabled}
                    @click=${() => this._send()}
                  >
                    ${this._('Check if it was saved')}
                  </md-filled-button>`
                : this._placement
                ? html`<md-filled-button
                    id="confirm-family"
                    type="button"
                    aria-describedby="shared-family"
                    ?disabled=${this._submitDisabled}
                    @click=${this._confirmFamily}
                    >${this._('Yes, send suggestion')}</md-filled-button
                  >`
                : html`<md-filled-button
                    type="submit"
                    ?disabled=${this._submitDisabled}
                    >${this.introduction
                      ? this._(
                          'Add %s',
                          [this._kept('given'), this._kept('surname')]
                            .filter(Boolean)
                            .join(' ')
                        )
                      : this._(this._saveLabel)}</md-filled-button
                  >`}
              ${this._showCancel
                ? html`<md-text-button
                    type="button"
                    ?disabled=${this._busy}
                    @click=${this._close}
                    >${this._('Cancel')}</md-text-button
                  >`
                : nothing}
            </div>`}
        ${renderCompanionPlacementGuidance(
          this._placement?.placement,
          this._.bind(this)
        )}
      </form>
    `
  }

  get _saveLabel() {
    return this._outcome === 'applied' ? 'Save to the tree' : 'Send suggestion'
  }

  get _showOutcome() {
    return true
  }

  get _showCancel() {
    return true
  }

  get _submitDisabled() {
    return this._busy || !this._placementAvailable
  }

  _renderDraftFields() {
    const options = Object.entries(kindLabels).filter(
      ([kind]) => kind !== 'parent' || this._canUsePlacement('parent')
    )
    return html`
      ${this.introduction
        ? ''
        : html`<div
            class="controls"
            role="group"
            aria-label=${this._('Change type')}
          >
            ${options.map(
              ([kind, label]) => html`<md-filter-chip
                data-kind=${kind}
                label=${this._(label)}
                .selected=${this._kind === kind}
                ?disabled=${this._busy}
                @click=${event => {
                  event.preventDefault()
                  if (kind !== this._kind) this._changeKind(kind)
                }}
              ></md-filter-chip>`
            )}
          </div>`}
      ${keyed(this._kind, this._renderKind())}
      ${this._textField(
        'source',
        'How do you know?',
        true,
        this._kind === 'parent'
          ? 'For example: family Bible, birth certificate, Aunt Ruth told me.'
          : ''
      )}
    `
  }

  _familyDetails(people) {
    const links = new Map()
    for (const family of this._families) {
      const parents = [family.father, family.mother]
        .map(parent => personProfileName(parent, {unnamed: ''}).trim())
        .filter(Boolean)
      for (const child of family.children ?? [])
        if (people.some(match => match.handle === child.handle))
          links.set(child.handle, {parents})
      for (const [person, spouse] of [
        [family.father, family.mother],
        [family.mother, family.father],
      ]) {
        if (
          person?.handle &&
          people.some(match => match.handle === person.handle)
        )
          links.set(person.handle, {
            spouse: personProfileName(spouse, {unnamed: ''}).trim(),
          })
      }
    }
    return links
  }

  _renderQuestion() {
    const {people, changed, selected} = this._question
    const translate = this._.bind(this)
    const [first] = people
    const other = first.role === 'other_parent'
    const multiple = people.length > 1
    const match = multiple ? selected : first
    const relative = knownName(
      this.person.name?.trim() ||
        personProfileName(this.person.profile, {unnamed: ''}),
      translate
    )
    const name = knownName(first.name, translate)
    const use = other && match?.can_use
    const search = match && !use && !match.gramps_id
    const href =
      !use && match?.gramps_id
        ? '/person/' + encodeURIComponent(match.gramps_id)
        : nothing
    return html`
      <div
        id="namesake-question"
        role="status"
        aria-atomic="true"
        aria-label=${this._attentionLabel ?? nothing}
        aria-describedby=${this._attentionLabel
          ? [
              changed && 'namesake-change',
              'namesake-prompt',
              !other && 'namesake-context',
            ]
              .filter(Boolean)
              .join(' ')
          : nothing}
        tabindex="-1"
      >
        ${changed
          ? html`<p id="namesake-change">
              ${translate(
                'Somebody changed this family just now. Please look again.'
              )}
            </p>`
          : nothing}
        <p class="lead" id="namesake-prompt">
          ${other
            ? translate(
                'Is this the same %s?',
                multiple ? name : namesakeName(first, translate)
              )
            : translate('Is this the same person?')}
        </p>
        ${other
          ? nothing
          : html`<p id="namesake-context">
              ${multiple
                ? translate(
                    namedRelatives[first.role],
                    relative,
                    people.length,
                    name
                  )
                : html`${translate(namedRelative[first.role], relative)}
                  ${namesakeName(first, translate)}.`}
            </p>`}
      </div>
      ${multiple
        ? html`<ul class="matches" aria-labelledby="namesake-question">
            ${namesakeChoices(
              people,
              translate,
              this._familyDetails(people)
            ).map((person, index) =>
              renderChoice(this, person, {
                life: person.life,
                more: person.detail,
                enabled: !this._busy && !this._outstanding,
                checked: people[index] === selected,
                choose: () => {
                  if (this._question?.people === people && !this._outstanding)
                    this._question = {
                      ...this._question,
                      selected: people[index],
                    }
                },
              })
            )}
          </ul>`
        : nothing}
      <div
        class="controls answers ${other ? 'parent-step' : ''}"
        @keydown=${event => {
          if (event.repeat && ['Enter', ' '].includes(event.key))
            event.preventDefault()
        }}
      >
        <md-outlined-button
          id="same-person"
          type="button"
          href=${href}
          ?disabled=${this._busy || !match || Boolean(this._outstanding)}
          @click=${event => {
            if (
              event.detail > 1 ||
              this._question?.people !== people ||
              this._busy ||
              this._outstanding
            ) {
              event.preventDefault()
              return
            }
            if (use) this._answerQuestion(people, match)
            if (search) {
              fireEvent(this, 'nav', {path: 'search'})
              fireEvent(window, 'search:query', {
                query: knownName(match.name, translate),
              })
            }
          }}
          >${translate(
            use || (other && !match)
              ? 'Yes, use this record'
              : search
              ? 'Yes, search by name'
              : 'Yes, open their page'
          )}</md-outlined-button
        >
        <md-outlined-button
          id="different-person"
          type="button"
          ?disabled=${this._busy || Boolean(this._outstanding)}
          @click=${event => {
            if (event.detail <= 1) this._answerQuestion(people)
          }}
          >${translate('No, somebody else')}</md-outlined-button
        >
        <md-text-button
          id="edit-draft"
          type="button"
          ?disabled=${this._busy}
          @click=${event => {
            if (event.detail <= 1 && this._question?.people === people)
              this._editDraft()
          }}
          >${translate('Change what I typed')}</md-text-button
        >
      </div>
    `
  }

  _renderKind() {
    if (this._kind === 'correction') return this._renderCorrection()
    if (this._kind === 'parent') return this._renderParent()
    return html`
      ${this._kind === 'birth' ? this._renderChild() : ''}
      ${this._kind === 'marriage' ? this._renderSpouse() : ''}
      ${this._renderDate(false)}
      ${this._renderPicker('place', 'Add a place', this._place)}
    `
  }

  // Both names go to the tree. A page, a list and the search need the surname.
  _renderNames(given, surname, {value, lead} = {}) {
    return html`
      ${lead ? html`<p class="lead">${this._(lead)}</p>` : ''}
      <div class="names">
        ${this._textField(given, 'Given name(s)', true)}
        ${this._textField(surname, 'Surname', false, '', value)}
      </div>
      <p class="hint">
        ${this._(
          'Use the surname from birth. For a woman, use her birth surname.'
        )}
      </p>
    `
  }

  _renderParent() {
    const missingRole = this._invalid === '[data-parent-role]'
    return html`
      <p class="lead">${this._('Who is the missing parent?')}</p>
      <div
        class="controls"
        role="group"
        aria-label=${this._('Parent')}
        aria-describedby=${missingRole ? 'suggestion-error' : nothing}
      >
        ${Object.entries(parentRoles).map(
          ([role, label]) => html`<md-filter-chip
            data-parent-role=${role}
            label=${this._(label)}
            .selected=${this._parentRole === role}
            ?disabled=${this._busy}
            @click=${event => {
              event.preventDefault()
              if (this._parentRole === role) return
              this._parentRole = role
              this._draftChanged()
            }}
          ></md-filter-chip>`
        )}
      </div>
      ${this._renderNames('given', 'surname')}
    `
  }

  _partner(family) {
    return [family.father, family.mother].find(
      profile => profile?.handle && profile.handle !== this.person.handle
    )
  }

  // Every family of this person, then a child with one known parent, and a
  // child whose other parent is new to the tree.
  get _otherParentOptions() {
    const families = this._draftChildFamilies ?? this._families
    const allowed = families.filter(({handle}) =>
      this._canUsePlacement('birth', handle)
    )
    const options = allowed.map(family => [
      family.handle,
      this._partner(family)
        ? this._familyLabel(family)
        : this._('One parent only'),
    ])
    if (allowed.every(family => this._partner(family)))
      options.push([ONE_PARENT, this._('One parent only')])
    options.push([NEW_PARENT, this._('Add other parent')])
    return options
  }

  get _childFamily() {
    return this._family ?? this._otherParentOptions[0]?.[0]
  }

  get _selectedChildFamily() {
    const family = this._childFamily
    return family === ONE_PARENT || family === NEW_PARENT ? null : family
  }

  get _childFamilyRecord() {
    return (this._draftChildFamilies ?? this._families).find(
      family => family.handle === this._selectedChildFamily
    )
  }

  get _parentFamily() {
    return this._guardsPlacement ? this._draftParentFamily : undefined
  }

  get _guardsPlacement() {
    return (
      canShowFamilyPicture(this.appState) &&
      guardsFamilyPlacement(this.appState)
    )
  }

  get _placementAvailable() {
    return this._canUsePlacement(
      this._kind,
      this._kind === 'parent' ? this._parentFamily : this._selectedChildFamily
    )
  }

  _canUsePlacement(kind, family) {
    return (
      !canShowFamilyPicture(this.appState) ||
      canAddAtPlacement(this.appState, kind, family)
    )
  }

  _capturePlacement() {
    this._draftChildFamilies = this._families
    this._draftParentFamily =
      this.person.profile?.primary_parent_family?.handle ??
      this.person.parent_family_list?.[0]
    if (this._kind === 'birth') this._family = this._otherParentOptions[0]?.[0]
  }

  // The other parent fills the opposite role unless the relative says so.
  get _newParentRole() {
    return this._otherRole ?? {0: 'father', 1: 'mother'}[this.person.gender]
  }

  // A child usually has the father's surname. It stays editable.
  get _fatherSurname() {
    if (this.person.gender === 1)
      return this.person.profile?.name_surname?.trim() ?? ''
    if (this._childFamily === NEW_PARENT)
      return this._newParentRole === 'father'
        ? (this._kept('otherSurname') ?? '').trim()
        : ''
    return this._childFamilyRecord?.father?.name_surname?.trim() ?? ''
  }

  _renderRoleChips(selected, onChange) {
    return Object.entries(parentRoles).map(
      ([role, label]) => html`<md-filter-chip
        data-other-role=${role}
        label=${this._(label)}
        .selected=${selected === role}
        ?disabled=${this._busy}
        @click=${event => {
          event.preventDefault()
          if (selected === role) return
          onChange(role)
          this._draftChanged()
        }}
      ></md-filter-chip>`
    )
  }

  _renderChild() {
    return html`
      ${this._select(
        'family',
        'Who is the other parent?',
        this._otherParentOptions,
        this._childFamily,
        value => {
          this._family = value
        }
      )}
      ${this._childFamily === NEW_PARENT
        ? html`<fieldset>
            <legend class="lead">${this._('Other parent')}</legend>
            <div class="controls">
              ${this._renderRoleChips(this._newParentRole, role => {
                this._otherRole = role
              })}
            </div>
            ${this._renderNames('otherGiven', 'otherSurname')}
          </fieldset>`
        : ''}
      ${this._renderNames('given', 'surname', {
        lead: 'Child',
        value: this._fatherSurname,
      })}
      <label class="adopted">
        <md-checkbox
          name="adopted"
          .checked=${!!this._kept('adopted')}
          ?disabled=${this._busy}
        ></md-checkbox>
        ${this._('Adopted')}
      </label>
    `
  }

  _renderSpouse() {
    return html`
      ${this._select(
        'spouseMode',
        'Spouse',
        [
          ['existing', 'Existing Person'],
          ['new', 'New person'],
        ],
        this._spouseMode,
        value => {
          this._spouseMode = value
        }
      )}
      ${this._spouseMode === 'existing'
        ? this._renderPicker(
            'person',
            'Select an existing spouse',
            this._spouse
          )
        : this._renderNames('given', 'surname')}
    `
  }

  _renderCorrection() {
    const targets = [
      ['name', 'Name'],
      ['married_name', 'Married name'],
    ]
    for (const [fact, label] of Object.entries(factLabels)) {
      if (
        fact === 'marriage'
          ? this._marriages.length
          : this._hasFact(this.person.profile?.[fact])
      ) {
        targets.push(
          [`${fact}.date`, `${label} date`],
          [`${fact}.place`, `${label} place`]
        )
      }
    }
    return html`
      ${this._select(
        'target',
        'Fact to correct',
        targets,
        this._target,
        value => {
          this._target = value
          this._family = null
        }
      )}
      ${this._target.startsWith('marriage.')
        ? this._select(
            'family',
            'Marriage',
            this._marriages.map(family => [
              family.handle,
              this._familyLabel(family),
            ]),
            this._selectedFamily(this._marriages),
            value => {
              this._family = value
            }
          )
        : ''}
      ${keyed(this._target, this._renderCorrectionValue())}
    `
  }

  _renderCorrectionValue() {
    if (this._target.endsWith('.date')) return this._renderDate(true)
    if (this._target.endsWith('.place')) {
      return this._renderPicker('place', 'Add a place', this._place)
    }
    const name = personProfileName(this.person.profile)
    if (this._target === 'married_name') {
      return html`
        <p class="hint">
          ${this._(
            'This adds a married name for %s. The birth name stays.',
            name
          )}
        </p>
        ${this._textField('surname', 'Married surname', true)}
      `
    }
    return html`
      <p class="hint">${this._('You are changing this name: %s.', name)}</p>
      <div class="names">
        ${this._textField('firstName', 'Given name(s)')}
        ${this._textField('surname', 'Surname')}
      </div>
      <p class="hint">
        ${this._(
          'Use the surname from birth. For a woman, use her birth surname.'
        )}
      </p>
      ${this._isSpouseSurname(this._kept('surname'))
        ? html`<div class="reading refused" id="married" role="status">
            ${this._(
              'Is this a married name? Add it as a married name, so the birth name stays.'
            )}
            <md-filter-chip
              id="as-married"
              label=${this._('Add as a married name')}
              ?disabled=${this._busy}
              @click=${event => {
                event.preventDefault()
                this._target = 'married_name'
                this._draftChanged()
              }}
            ></md-filter-chip>
          </div>`
        : ''}
    `
  }

  _isSpouseSurname(typed) {
    const plain = name => (name ?? '').trim().toLowerCase()
    const surname = plain(typed)
    return (
      surname !== '' &&
      surname !== plain(this.person.profile?.name_surname) &&
      this._families.some(
        family => plain(this._partner(family)?.name_surname) === surname
      )
    )
  }

  _renderDate(
    required,
    label = this.introduction && this._kind === 'birth' ? 'Birth date' : 'Date'
  ) {
    return html`
      ${this._textField(
        'date',
        label,
        required,
        'For example: June 14, 2019, 6/14/2019, 2019, or about 1932.'
      )}
      ${this._renderDateReading()}
    `
  }

  // Show what the tree would store before anything is sent. A complaint waits
  // until the relative has finished typing.
  _renderDateReading() {
    const {status, shown, ambiguous} = readFamilyDate(this._date)
    if (status === 'empty' || (status !== 'ok' && !this._kept('dateChecked')))
      return ''
    if (status === 'ok') {
      return html`<p class="reading" id="date-reading" role="status">
        ${this._('We read this as: %s.', shown)}
        ${ambiguous
          ? this._(
              'The month comes first. If that is wrong, write the month as a word.'
            )
          : ''}
      </p>`
    }
    return html`<div class="reading refused" id="date-reading" role="status">
      ${this._kept('dateAsWritten')
        ? this._('We keep your words. The tree cannot work out ages from them.')
        : this._(dateRefusals[status])}
      ${status === 'unreadable'
        ? html`<md-filter-chip
            id="as-written"
            label=${this._('Save as written')}
            .selected=${this._kept('dateAsWritten')}
            ?disabled=${this._busy}
            @click=${event => {
              event.preventDefault()
              this._keep('dateAsWritten', !this._kept('dateAsWritten'))
              this._draftChanged()
            }}
          ></md-filter-chip>`
        : ''}
    </div>`
  }

  _textField(name, label, required = false, hint = '', value = undefined) {
    const evidence = name === 'source' && monthBirthDates(this.appState)
    const supporting = [hint, evidence && 'Relatives can read this.']
      .filter(Boolean)
      .map(text => this._(text))
      .join(' ')
    return html`<md-outlined-text-field
      name=${name}
      label=${this._(label)}
      .value=${this._kept(name) ?? value ?? ''}
      supporting-text=${supporting}
      error-text=${name === 'date' && this._dateError
        ? this._(this._dateError)
        : nothing}
      ?required=${required}
      ?error=${this._invalid === `[name="${name}"]`}
      ?disabled=${this._busy}
    ></md-outlined-text-field>`
  }

  _unnamedSelection(selection) {
    return selection.handle
  }

  get _partnerNameRequired() {
    return 'Enter the spouse’s name.'
  }

  get _linksPartner() {
    return false
  }

  get _partnerSelectionRequired() {
    return 'Choose a spouse.'
  }

  _spouseValue(value) {
    return {...value, spouse: this._spouse.handle}
  }

  _correctedName(first, surname) {
    return {...(first && {first_name: first}), ...(surname && {surname})}
  }

  get _nameCorrectionRequired() {
    return 'Enter a given name or surname.'
  }

  _renderPicker(type, label, selection) {
    return html`<div class="controls">
      <grampsjs-form-select-object
        data-picker=${type}
        objectType=${type}
        .appState=${this.appState}
        .objects=${type === 'person' ? [{handle: this.person.handle}] : []}
        .label=${this._(label)}
        ?allowText=${type === 'place'}
        ?disabled=${this._busy}
        @select-object:changed=${event => {
          const selected = event.detail.objects[0]
          this._draftChanged()
          if (type === 'person') this._spouse = selected
          else this._keep('place', selected)
        }}
      ></grampsjs-form-select-object>
      ${selection
        ? html`
            <span
              >${selection.text
                ? this._('“%s” (not in the place list)', selection.text)
                : objectDescription(
                    type,
                    selection.object ?? {},
                    this.appState.i18n.strings
                  ) || selection.handle}</span
            >
            <md-text-button
              type="button"
              ?disabled=${this._busy}
              @click=${() => {
                this._draftChanged()
                if (type === 'person') this._spouse = null
                else this._keep('place', null)
              }}
              >${this._('Clear selection')}</md-text-button
            >
          `
        : ''}
    </div>`
  }

  _select(
    name,
    label,
    options,
    value,
    onChange,
    {chipsOnly = false, labelArgs = []} = {}
  ) {
    const change = key => {
      if (key === value) return
      onChange(key)
      this._draftChanged()
    }
    const optionLabel = text => (name === 'family' ? text : this._(text))
    if (chipsOnly || options.length < 8) {
      return html`
        <div class="choice-field">
          <span id=${`${name}-label`}>${this._(label, ...labelArgs)}</span>
          <div class="controls" role="group" aria-labelledby=${`${name}-label`}>
            ${options.map(([key, text]) =>
              this._renderChoice(
                name,
                key,
                optionLabel(text),
                key === value,
                change
              )
            )}
          </div>
        </div>
      `
    }
    return html`
      <md-outlined-select
        name=${name}
        label=${this._(label)}
        ?disabled=${this._busy}
        @change=${event => change(event.currentTarget.value)}
      >
        ${options.map(
          ([key, text]) => html` <md-select-option
            value=${key}
            ?selected=${key === value}
          >
            <span slot="headline">${optionLabel(text)}</span>
          </md-select-option>`
        )}
      </md-outlined-select>
    `
  }

  _renderChoice(name, key, label, selected, change) {
    return html`<md-filter-chip
      data-choice=${name}
      data-value=${key}
      label=${label}
      .selected=${selected}
      ?disabled=${this._busy}
      @click=${event => {
        event.preventDefault()
        change(key)
      }}
    ></md-filter-chip>`
  }

  _selectedFamily(families) {
    return (
      families.find(family => family.handle === this._family)?.handle ??
      families[0]?.handle
    )
  }

  _familyLabel(family) {
    const partner = this._partner(family)
    return (
      [
        partner && personProfileName(partner),
        family.marriage?.date,
        !partner && family.gramps_id,
      ]
        .filter(Boolean)
        .join(' · ') || family.handle
    )
  }

  async _start() {
    if (!this._placementAvailable) {
      this._clearDraft()
      this._changeKind('correction')
    } else this._capturePlacement()
    this._open = true
    this._error = ''
    this._actionSuccess = ''
    await this.updateComplete
    this.renderRoot.querySelector(`[data-kind="${this._kind}"]`)?.focus()
  }

  async _close() {
    if (this._busy) return
    this._clearDraft()
    if (this.introduction) return fireEvent(this, 'companion:add-cancelled')
    await this.updateComplete
    this.renderRoot.querySelector('#suggest')?.focus()
  }

  async _dismissConfirmation() {
    this._confirmation = ''
    await this.updateComplete
    const root = this.renderRoot
    const target = this._open
      ? root.querySelector(`[data-kind="${this._kind}"]`)
      : root.querySelector('#suggest')
    target?.focus()
  }

  _clearDraft() {
    this._lessExact = null
    this._dateError = ''
    this._outstanding = null
    this._question = null
    this._open = false
    this._error = ''
    this._parentRole = undefined
    this._resetFields()
    this._invalid = null
    this._placement = null
  }

  _changeKind(kind) {
    this._kind = kind
    this._draftChanged()
    this._spouse = null
    this._family = null
    this._otherRole = undefined
    this._capturePlacement()
  }

  _onInput(event) {
    const {name, value} = event.target
    if (name) this._keep(name, value)
    if (name === 'date') this._keep('dateAsWritten', false)
    this._draftChanged()
  }

  _onChange(event) {
    if (event.target.name === 'date') this._keep('dateChecked', true)
    if (event.target.name === 'adopted') {
      this._keep('adopted', event.target.checked)
      this._draftChanged()
    }
  }

  _draftChanged() {
    if (this._outstanding) return
    this._dateError = ''
    this._question = null
    this._error = ''
    this._placement = null
    this._invalid = null
  }

  _showMissing(selector, message) {
    this._invalid = selector
    this._error = this._(message)
    this._focusSaveAttention('#suggestion-error')
  }

  _focusSaveAttention(selector) {
    return focusCompanionMessage(this, selector)
  }

  _confirmFamily(event) {
    const body = this._payload(event.currentTarget.closest('form'))
    const {draft, placement} = this._placement
    if (draft !== JSON.stringify(body)) {
      this._draftChanged()
      return
    }
    this._send(body, {placementToken: placement.token})
  }

  _readField(form, name) {
    return form.querySelector(`[name="${name}"]`)?.value?.trim() ?? ''
  }

  _payload(form, showMissing = false) {
    if (!this._placementAvailable) return null
    const read = name => this._readField(form, name)
    const missing = (selector, message) => {
      if (showMissing) this._showMissing(selector, message)
      return null
    }
    const source = read('source')
    const marriage =
      this._kind === 'correction' && this._target.startsWith('marriage.')
    const family = marriage ? this._selectedFamily(this._marriages) : null
    const typedDate = this._linksPartner ? '' : read('date')
    const {status: dateStatus} = readFamilyDate(typedDate)
    const date =
      dateStatus === 'unreadable'
        ? {text: typedDate, as_written: true}
        : typedDate
    const place = this._place?.text
      ? {text: this._place.text}
      : this._place?.handle
    const newName = (given = 'given', surname = 'surname') => {
      const name = {first_name: read(given), surname: read(surname)}
      return name.first_name || name.surname ? name : null
    }
    const name = newName()
    const body = {kind: this._kind, person: this.person.handle, source}

    if (
      dateRefusals[dateStatus] &&
      !(dateStatus === 'unreadable' && this._kept('dateAsWritten'))
    ) {
      if (showMissing) this._keep('dateChecked', true)
      return missing('[name="date"]', dateRefusals[dateStatus])
    }
    if (family) body.family = family
    if (this._kind === 'parent') {
      if (!this._parentRole)
        return missing('[data-parent-role]', 'Choose Father or Mother.')
      if (!name) return missing('[name="given"]', 'Enter the parent’s name.')
      body.field = 'parent'
      body.value = {}
      body.new_person = {name, gender: this._parentRole === 'father' ? 1 : 0}
      if (this._parentFamily) body.family = this._parentFamily
      if (this._guardsPlacement)
        body.expected_placement = this._parentFamily ?? null
    } else if (this._kind === 'correction') {
      body.field = this._target
      if (body.field === 'name') {
        body.value = this._correctedName(read('firstName'), read('surname'))
        if (!Object.values(body.value).some(Boolean))
          return missing('[name="firstName"]', this._nameCorrectionRequired)
      } else if (body.field === 'married_name') {
        const surname = read('surname')
        if (!surname)
          return missing('[name="surname"]', 'Enter the married surname.')
        body.value = {surname}
      } else if (body.field.endsWith('.date')) {
        if (!date) return missing('[name="date"]', 'Enter a date.')
        body.value = date
      } else {
        if (!place) return missing('[data-picker="place"]', 'Choose a place.')
        body.value = place
      }
    } else {
      body.value = {...(date && {date}), ...(place && {place})}
      if (this._kind === 'birth') {
        const other = newName('otherGiven', 'otherSurname')
        if (this._childFamily === NEW_PARENT) {
          if (!this._newParentRole)
            return missing('[data-other-role]', 'Choose Father or Mother.')
          if (!other)
            return missing(
              '[name="otherGiven"]',
              'Enter the other parent’s name.'
            )
          body.other_parent = {
            name: other,
            gender: this._newParentRole === 'father' ? 1 : 0,
          }
        } else if (this._selectedChildFamily) {
          const selected = this._childFamilyRecord
          if (!selected) return null
          body.family = this._selectedChildFamily
          if (this._guardsPlacement)
            body.expected_placement = [
              selected.father?.handle ?? null,
              selected.mother?.handle ?? null,
            ]
        }
        if (!name) return missing('[name="given"]', 'Enter the child’s name.')
        body.kind = form.querySelector('[name=adopted]')?.checked
          ? 'adoption'
          : 'birth'
        body.field = 'children'
        body.new_person = {name}
      } else if (this._kind === 'marriage') {
        body.field = 'spouse'
        if (this._spouseMode === 'new') {
          if (!name) return missing('[name="given"]', this._partnerNameRequired)
          body.new_person = {name}
        } else if (
          this._spouse?.handle &&
          this._spouse.handle !== body.person
        ) {
          body.value = this._spouseValue(body.value)
        } else {
          return missing(
            '[data-picker="person"]',
            this._partnerSelectionRequired
          )
        }
      } else {
        body.field = 'died'
      }
    }
    if (!source || /[\r\n\u0085\u2028\u2029]/.test(source))
      return missing('[name="source"]', 'Tell us how you know.')
    return body
  }

  async _submissionEntry(input, sub) {
    // Fingerprint the draft so a tab can recover without storing its fields.
    // On an insecure connection, Web Crypto hashing may be unavailable.
    if (!crypto.subtle || !sub) return null
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(input)
    )
    const fingerprint = [...new Uint8Array(digest)]
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
    return `grampsjs:submission:${fingerprint}`
  }

  async _submissionKey(body, {sub, tree} = {}) {
    const input = JSON.stringify([tree, sub, body])
    const entry = await this._submissionEntry(input, sub)
    if (entry) {
      const key = sessionStorage.getItem(entry) ?? makeHandle()
      return {
        key,
        remember: () => sessionStorage.setItem(entry, key),
        confirm: () => sessionStorage.removeItem(entry),
      }
    }
    const key = this._pendingSubmissions.get(input) ?? makeHandle()
    return {
      key,
      remember: () => this._pendingSubmissions.set(input, key),
      confirm: () => this._pendingSubmissions.delete(input),
    }
  }

  _submit(event) {
    event.preventDefault()
    if (this._busy) return
    if (this._outstanding) return this._send()
    if (this._placement || this._question) return
    const body = this._payload(event.currentTarget, true)
    if (body) this._send(body)
  }

  _askNamesakes(draft, namesakes, changed = false) {
    this._placement = null
    const people = namesakes.filter(person => person.role !== 'other_parent')
    const parents = namesakes.filter(person => person.role === 'other_parent')
    this._question = {
      draft,
      namesakes,
      changed,
      people: people.length ? people : parents,
      next: people.length ? parents : [],
    }
    this._focusSaveAttention('#namesake-question')
  }

  _answerQuestion(people, useParent) {
    if (this._busy || this._question?.people !== people) return
    if (this._outstanding) return
    const {draft, namesakes, next} = this._question
    if (next.length) {
      this._question = {draft, namesakes, people: next, next: []}
      focusCompanionMessage(this, '#namesake-question')
      return
    }
    const different = namesakes
      .filter(person => person !== useParent)
      .map(({handle, role}) => ({handle, role}))
    this._send(draft.body, {
      placementToken: draft.placementToken,
      answers: {
        ...(different.length && {different_person: different}),
        ...(useParent && {use_other_parent: useParent.handle}),
      },
    })
  }

  _editDraft() {
    if (this._busy) return
    this._draftChanged()
    focusCompanionMessage(this, '[name="given"], [name="fullName"]')
  }

  async _send(body, {placementToken, answers} = {}, lifecycle) {
    if (this._busy) return
    const {auth} = this.appState
    const {sub, tree} = auth?.claims ?? {}
    const pending = this._outstanding
    if (pending && (!sub || pending.sub !== sub || pending.tree !== tree))
      return this._close()
    if (!this._canSend) return
    const session = auth.session
    if (pending) {
      body = pending.body
      placementToken = pending.placementToken
      answers = pending.answers
    }
    const placementAvailable = () =>
      this._canUsePlacement(body.kind, body.family) &&
      (!Object.hasOwn(body, 'expected_placement') ||
        guardsFamilyPlacement(this.appState))
    if (!placementAvailable()) return
    this._busy = true
    this._dateError = ''
    this._error = ''
    this._invalid = null
    const payload = {
      ...body,
      ...(body.kind !== 'sibling' && {ask_namesakes: true}),
      ...(placementToken && {placement_token: placementToken}),
    }
    const isCurrent = () =>
      placementAvailable() && (!lifecycle || lifecycle.isCurrent())
    try {
      const submission =
        pending?.submission ?? (await this._submissionKey(payload, {sub, tree}))
      if (!isCurrent()) return
      const recovery = pending || submission.recovery
      if (!pending && recovery) answers = recovery.answers
      if (
        !recovery &&
        !answers &&
        (body.kind === 'parent' ||
          (body.family && ['birth', 'adoption'].includes(body.kind)))
      ) {
        const validation = await companionRequest(auth, '/items/validate', {
          method: 'POST',
          body: payload,
          signal: lifecycle?.controller.signal,
        })
        if (!isCurrent()) return
        if (validation?.namesakes?.length) {
          this._askNamesakes({body, placementToken}, validation.namesakes)
          return
        }
        if (validation?.admin_review) this._outcome = 'admin'
      }
      auth.assertSession?.(session)
      submission.remember(answers)
      // Hold the exact POST in memory until the service confirms or refuses it.
      this._outstanding = pending ?? {
        sub,
        tree,
        body,
        placementToken,
        answers,
        submission,
        request: {...payload, ...answers},
        needsRecovery: Boolean(recovery),
      }
      let result = await companionRequest(auth, '/items', {
        method: 'POST',
        body: this._outstanding.request,
        idempotencyKey: submission.key,
        signal: lifecycle?.controller.signal,
        finishInFlight: lifecycle?.finishInFlight,
      })
      auth.assertSession?.(session)
      if (!isCurrent()) {
        if (lifecycle?.finishInFlight && result?.item) {
          // Keep the replay entry until a form can show the result.
          this._outstanding = null
          if (
            this.appState.auth === auth &&
            auth.session === session &&
            auth.claims?.sub === sub &&
            auth.claims?.tree === tree &&
            isAppliedCompanionResult(result)
          )
            fireEvent(window, 'db:changed', {
              companionSlotSaved: true,
              afterNavigation: true,
            })
        } else if (this._outstanding) {
          this._outstanding = {...this._outstanding, needsRecovery: true}
        }
        return
      }
      if (!result.item) throw new CompanionError(0)
      submission.confirm()
      this._outstanding = null
      if (this.introduction) {
        result = await this._finishAddition(auth, result)
        auth.assertSession?.(session)
      }
      if (this._onSaved(result, body)) {
        // A route change can detach the slot before its view hears the save.
        if (auth.session === session && isAppliedCompanionResult(result))
          fireEvent(window, 'db:changed', {companionSlotSaved: true})
        this._clearDraft()
        return
      }
      this._result = result
      this._confirmation =
        result.waiting && !result.admin_review
          ? this._('This suggestion is waiting for review.')
          : suggestionConfirmation(
              result.applied || result.item.state === 'applied',
              this._.bind(this),
              result.admin_review ??
                (this._outcome === 'admin' && !result.applied)
            )
      if (this.introduction)
        fireEvent(this, 'companion:add-finished', {
          result,
          message: this._confirmation,
        })
      else fireEvent(this, 'companion:item-updated', {item: result.item})
      if (
        auth.session === session &&
        (result.applied ||
          (this.introduction && result.item.state === 'applied'))
      )
        fireEvent(window, 'db:changed')
      this._clearDraft()
      focusCompanionMessage(this, '#suggestion-confirmation')
    } catch (error) {
      const uncertain =
        !isCurrent() ||
        error.status === 408 ||
        (this._outstanding?.needsRecovery &&
          [401, 403, 429].includes(error.status))
      if (
        error.status >= 400 &&
        error.status < 500 &&
        !uncertain &&
        this._outstanding
      ) {
        // An initial question leaves the key free for the answer.
        if (error.code !== 'namesake_question' || answers || pending)
          this._outstanding.submission.confirm()
        this._outstanding = null
      } else if (this._outstanding) {
        this._outstanding = {...this._outstanding, needsRecovery: true}
      }
      if (!isCurrent()) return
      if (error.status === 409 && error.code === 'namesake_question') {
        if (error.namesakes?.length)
          this._askNamesakes(
            {body, placementToken},
            error.namesakes,
            Boolean(answers)
          )
        else {
          this._draftChanged()
          this._error = this._(
            'Somebody changed this family just now. Please look again.'
          )
          this._focusSaveAttention('#suggestion-error')
        }
        return
      }
      if (this._handleSaveQuestion(error, body)) return
      const placement = body.kind === 'parent' && companionPlacement(error)
      if (placement) {
        this._question = null
        this._placement = {draft: JSON.stringify(body), placement}
        focusCompanionMessage(this, '#shared-family')
      } else {
        if (error.code === 'less_exact' && !body.less_exact) {
          this._lessExact = confirmed => {
            this._lessExact = null
            if (confirmed) this._send({...body, less_exact: true})
          }
          return
        }
        if ([409, 422].includes(error.status)) this._draftChanged()
        if (error.message === monthAlreadyKnown) {
          this._invalid = '[name="date"]'
          this._dateError = monthAlreadyKnown
          this._focusSaveAttention(this._invalid)
          return
        }
        this._error =
          body.kind === 'parent' && error.status === 422 && error.message
            ? error.message
            : companionErrorMessage(error, this._.bind(this))
        this._focusSaveAttention('#suggestion-error')
      }
    } finally {
      this._busy = false
    }
  }

  _onSaved() {
    return false
  }

  _handleSaveQuestion() {
    return false
  }

  async _finishAddition(auth, result) {
    const {item, applied, admin_review: adminReview} = result
    if (applied || item.state === 'applied') return result
    if (
      adminReview ||
      item.already ||
      item.namesakes?.length ||
      !item.actions?.includes('accept')
    )
      return {...result, waiting: true}
    try {
      const accepted = await companionAction(auth, item, 'accept')
      if (
        accepted.item &&
        (accepted.applied ||
          ['applied', 'validated'].includes(accepted.item.state))
      )
        return {...accepted, applied: true}
      return {...result, waiting: true}
    } catch {
      // The suggestion was saved. Only its review can be retried.
      return {...result, waiting: true}
    }
  }

  _updateResult(event) {
    this._result = {item: event.detail.item}
    this._error = ''
    this._actionSuccess = event.detail.message
    if (this._actionSuccess)
      focusCompanionMessage(this, '#suggestion-action-success')
  }

  _undoConflict(event) {
    this._updateResult(event)
    const {item, undoMessage} = event.detail
    const {revision, current} = item
    this._error =
      undoMessage ||
      `${this._('Revision %s', revision)} · ${current} · ${this._(
        'Review the current value and decide again.'
      )}`
    focusCompanionMessage(this, '#suggestion-error')
  }
}

customElements.define('grampsjs-companion-suggest', GrampsjsCompanionSuggest)
