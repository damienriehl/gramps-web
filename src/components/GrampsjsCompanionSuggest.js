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

import {CompanionError, companionRequest} from '../companionApi.js'
import {
  canSuggestCompanionChange,
  companionErrorMessage,
  companionPlacement,
  companionStyles,
  focusCompanionMessage,
  parentRoles,
  renderCompanionPlacement,
  renderCompanionPlacementGuidance,
  renderCompanionState,
  suggestionConfirmation,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personProfileName} from '../personName.js'
import {fireEvent, makeHandle, objectDescription} from '../util.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsFormSelectObject.js'

const kindLabels = {
  birth: 'Birth',
  death: 'Death',
  marriage: 'Marriage',
  correction: 'Correction',
  parent: 'Add a parent',
}
const factLabels = {birth: 'Birth', death: 'Death', marriage: 'Marriage'}

class GrampsjsCompanionSuggest extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {attribute: false},
      _open: {state: true},
      _kind: {state: true},
      _parentRole: {state: true},
      _placement: {state: true},
      _target: {state: true},
      _family: {state: true},
      _invalid: {state: true},
      _spouseMode: {state: true},
      _spouse: {state: true},
      _place: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _result: {state: true},
      _confirmation: {state: true},
      _actionSuccess: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          margin-block: 8px;
        }
        form {
          display: grid;
          gap: 10px;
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
          --md-filter-chip-selected-label-text-color: var(
            --choice-selected-text
          );
          --md-filter-chip-selected-focus-label-text-color: var(
            --choice-selected-text
          );
          --md-filter-chip-selected-hover-label-text-color: var(
            --choice-selected-text
          );
          --md-filter-chip-selected-pressed-label-text-color: var(
            --choice-selected-text
          );
          --md-filter-chip-selected-leading-icon-color: var(
            --choice-selected-text
          );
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
          width: 44px;
          height: 44px;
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
      `,
    ]
  }

  constructor() {
    super()
    this._open = false
    this._kind = 'correction'
    this._target = 'name'
    this._spouseMode = 'existing'
    this._spouse = null
    this._place = null
    this._busy = false
    this._error = ''
    this._result = null
    this._pendingSubmissions = new Map()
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
    if (!this.person?.handle || !canSuggestCompanionChange(this.appState))
      return ''
    return html`
      <md-filled-button
        id="suggest"
        aria-expanded=${this._open}
        aria-controls="suggestion-form"
        ?disabled=${this._open}
        @click=${this._start}
      >
        ${this._('Suggest a change')}
      </md-filled-button>
      ${this._open ? this._renderForm() : ''}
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
    const options = Object.entries(kindLabels).filter(
      ([kind]) => kind !== 'birth' || this._families.length
    )
    return html`
      <form
        id="suggestion-form"
        novalidate
        @submit=${this._submit}
        @input=${this._draftChanged}
      >
        <div class="controls" role="group" aria-label=${this._('Change type')}>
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
        </div>
        ${keyed(this._kind, this._renderKind())}
        ${this._textField(
          'source',
          'How do you know?',
          true,
          this._kind === 'parent'
            ? 'For example: family Bible, birth certificate, Aunt Ruth told me.'
            : ''
        )}
        ${this._error
          ? html`<p id="suggestion-error" role="alert" tabindex="-1">
              ${this._error}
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
        <div class="controls">
          ${this._placement
            ? html`<md-filled-button
                id="confirm-family"
                type="button"
                aria-describedby="shared-family"
                ?disabled=${this._busy}
                @click=${this._confirmFamily}
                >${this._('Yes, send suggestion')}</md-filled-button
              >`
            : html`<md-filled-button type="submit" ?disabled=${this._busy}
                >${this._('Send suggestion')}</md-filled-button
              >`}
          <md-text-button
            type="button"
            ?disabled=${this._busy}
            @click=${this._close}
            >${this._('Cancel')}</md-text-button
          >
        </div>
        ${renderCompanionPlacementGuidance(
          this._placement?.placement,
          this._.bind(this)
        )}
      </form>
    `
  }

  _renderKind() {
    if (this._kind === 'correction') return this._renderCorrection()
    if (this._kind === 'parent') return this._renderParent()
    return html`
      ${this._kind === 'birth' ? this._renderChild() : ''}
      ${this._kind === 'marriage' ? this._renderSpouse() : ''}
      ${this._renderDate(false)}
      ${this._renderPicker('place', 'Select an existing place', this._place)}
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
      ${this._textField('newPerson', 'Parent’s name', true)}
    `
  }

  _renderChild() {
    return html`
      ${this._select(
        'family',
        'Family',
        this._families.map(family => [
          family.handle,
          this._familyLabel(family),
        ]),
        this._selectedFamily(this._families),
        value => {
          this._family = value
        }
      )}
      ${this._textField('newPerson', 'Child’s name', true)}
      <label class="adopted">
        <md-checkbox name="adopted" ?disabled=${this._busy}></md-checkbox>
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
        : this._textField('newPerson', 'Spouse’s name', true)}
    `
  }

  _renderCorrection() {
    const targets = [['name', 'Name']]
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
          this._place = null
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
      return this._renderPicker(
        'place',
        'Select an existing place',
        this._place
      )
    }
    return html`
      ${this._textField('firstName', 'Given name')}
      ${this._textField('surname', 'Surname')}
    `
  }

  _renderDate(required) {
    return this._textField(
      'date',
      'Date',
      required,
      'Partial and qualified dates are accepted, such as about 1900.'
    )
  }

  _textField(name, label, required = false, hint = '') {
    return html`<md-outlined-text-field
      name=${name}
      label=${this._(label)}
      supporting-text=${hint ? this._(hint) : ''}
      ?required=${required}
      ?error=${this._invalid === `[name="${name}"]`}
      ?disabled=${this._busy}
    ></md-outlined-text-field>`
  }

  _renderPicker(type, label, selection) {
    return html`<div class="controls">
      <grampsjs-form-select-object
        data-picker=${type}
        objectType=${type}
        .appState=${this.appState}
        .objects=${type === 'person' ? [{handle: this.person.handle}] : []}
        .label=${this._(label)}
        ?disabled=${this._busy}
        @select-object:changed=${event => {
          const selected = event.detail.objects[0]
          this._draftChanged()
          if (type === 'person') this._spouse = selected
          else this._place = selected
        }}
      ></grampsjs-form-select-object>
      ${selection
        ? html`
            <span
              >${objectDescription(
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
                else this._place = null
              }}
              >${this._('Clear selection')}</md-text-button
            >
          `
        : ''}
    </div>`
  }

  _select(name, label, options, value, onChange) {
    const change = key => {
      if (key === value) return
      onChange(key)
      this._draftChanged()
    }
    const optionLabel = text => (name === 'family' ? text : this._(text))
    if (options.length < 8) {
      return html`
        <div class="choice-field">
          <span id=${`${name}-label`}>${this._(label)}</span>
          <div class="controls" role="group" aria-labelledby=${`${name}-label`}>
            ${options.map(
              ([key, text]) => html`<md-filter-chip
                data-choice=${name}
                data-value=${key}
                label=${optionLabel(text)}
                .selected=${key === value}
                ?disabled=${this._busy}
                @click=${event => {
                  event.preventDefault()
                  change(key)
                }}
              ></md-filter-chip>`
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

  _selectedFamily(families) {
    return (
      families.find(family => family.handle === this._family)?.handle ??
      families[0]?.handle
    )
  }

  _familyLabel(family) {
    const partner = [family.father, family.mother].find(
      profile => profile && profile.handle !== this.person.handle
    )
    return (
      [
        partner && personProfileName(partner),
        family.marriage?.date,
        family.gramps_id,
      ]
        .filter(Boolean)
        .join(' · ') || family.handle
    )
  }

  async _start() {
    this._open = true
    this._error = ''
    this._actionSuccess = ''
    await this.updateComplete
    this.renderRoot.querySelector(`[data-kind="${this._kind}"]`)?.focus()
  }

  async _close() {
    this._clearDraft()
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
    this._open = false
    this._error = ''
    this._place = null
    this._spouse = null
    this._parentRole = undefined
    this._family = null
    this._invalid = null
    this._placement = null
  }

  _changeKind(kind) {
    this._kind = kind
    this._draftChanged()
    this._family = null
    this._place = null
    this._spouse = null
  }

  _draftChanged() {
    this._error = ''
    this._placement = null
    this._invalid = null
  }

  _showMissing(selector, message) {
    this._invalid = selector
    this._error = this._(message)
    focusCompanionMessage(this, '#suggestion-error')
  }

  _confirmFamily(event) {
    const body = this._payload(event.currentTarget.closest('form'))
    const {draft, placement} = this._placement
    if (draft !== JSON.stringify(body)) {
      this._draftChanged()
      return
    }
    this._send(body, placement.token)
  }

  _payload(form, showMissing = false) {
    const read = name =>
      form.querySelector(`[name="${name}"]`)?.value?.trim() ?? ''
    const missing = (selector, message) => {
      if (showMissing) this._showMissing(selector, message)
      return null
    }
    const source = read('source')
    const families =
      this._kind === 'birth'
        ? this._families
        : this._kind === 'correction' && this._target.startsWith('marriage.')
        ? this._marriages
        : []
    const family = this._selectedFamily(families)
    const date = read('date')
    const place = this._place?.handle
    const name = read('newPerson')
    const body = {kind: this._kind, person: this.person.handle, source}

    if (family) body.family = family
    if (this._kind === 'parent') {
      if (!this._parentRole)
        return missing('[data-parent-role]', 'Choose Father or Mother.')
      if (!name)
        return missing('[name="newPerson"]', 'Enter the parent’s name.')
      body.field = 'parent'
      body.value = {}
      body.new_person = {name, gender: this._parentRole === 'father' ? 1 : 0}
    } else if (this._kind === 'correction') {
      body.field = this._target
      if (body.field === 'name') {
        const first = read('firstName')
        const surname = read('surname')
        if (!first && !surname)
          return missing('[name="firstName"]', 'Enter a given name or surname.')
        body.value = {
          ...(first && {first_name: first}),
          ...(surname && {surname}),
        }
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
        if (!family) return missing('[data-kind]', 'Choose a family.')
        if (!name)
          return missing('[name="newPerson"]', 'Enter the child’s name.')
        body.kind = form.querySelector('[name=adopted]').checked
          ? 'adoption'
          : 'birth'
        body.field = 'children'
        body.new_person = {name}
      } else if (this._kind === 'marriage') {
        body.field = 'spouse'
        if (this._spouseMode === 'new') {
          if (!name)
            return missing('[name="newPerson"]', 'Enter the spouse’s name.')
          body.new_person = {name}
        } else if (
          this._spouse?.handle &&
          this._spouse.handle !== body.person
        ) {
          body.value.spouse = this._spouse.handle
        } else {
          return missing('[data-picker="person"]', 'Choose a spouse.')
        }
      } else {
        body.field = 'died'
      }
    }
    if (!source || /[\r\n\u0085\u2028\u2029]/.test(source))
      return missing('[name="source"]', 'Tell us how you know.')
    return body
  }

  async _submissionKey(body, {sub, tree} = {}) {
    const input = JSON.stringify([tree, sub, body])
    // Keep a tab's outstanding key across reloads without storing the draft.
    // On an insecure connection, Web Crypto hashing may be unavailable.
    if (crypto.subtle && sub) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(input)
      )
      const fingerprint = [...new Uint8Array(digest)]
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('')
      const entry = `grampsjs:submission:${fingerprint}`
      const key = sessionStorage.getItem(entry) ?? makeHandle()
      sessionStorage.setItem(entry, key)
      return {key, confirm: () => sessionStorage.removeItem(entry)}
    }
    const key = this._pendingSubmissions.get(input) ?? makeHandle()
    this._pendingSubmissions.set(input, key)
    return {key, confirm: () => this._pendingSubmissions.delete(input)}
  }

  _submit(event) {
    event.preventDefault()
    if (this._busy || this._placement) return
    const body = this._payload(event.currentTarget, true)
    if (body) this._send(body)
  }

  async _send(body, placementToken) {
    if (this._busy || !canSuggestCompanionChange(this.appState)) return
    this._busy = true
    this._error = ''
    this._invalid = null
    const {auth} = this.appState
    const session = auth.session
    const payload = placementToken
      ? {...body, placement_token: placementToken}
      : body
    try {
      if (body.kind === 'parent') {
        await companionRequest(auth, '/items/validate', {
          method: 'POST',
          body: payload,
        })
      }
      const submission = await this._submissionKey(payload, auth.claims)
      auth.assertSession?.(session)
      const result = await companionRequest(auth, '/items', {
        method: 'POST',
        body: payload,
        idempotencyKey: submission.key,
      })
      auth.assertSession?.(session)
      if (!result.item) throw new CompanionError(0)
      submission.confirm()
      this._result = result
      this._confirmation = suggestionConfirmation(
        result.applied || result.item.state === 'applied',
        this._.bind(this)
      )
      fireEvent(this, 'companion:item-updated', {item: result.item})
      if (this._result.applied) fireEvent(window, 'db:changed')
      this._clearDraft()
      focusCompanionMessage(this, '#suggestion-confirmation')
    } catch (error) {
      const placement = body.kind === 'parent' && companionPlacement(error)
      if (placement) {
        this._placement = {draft: JSON.stringify(body), placement}
        focusCompanionMessage(this, '#shared-family')
      } else {
        if ([409, 422].includes(error.status)) this._draftChanged()
        this._error =
          body.kind === 'parent' && error.status === 422 && error.message
            ? error.message
            : companionErrorMessage(error, this._.bind(this))
        focusCompanionMessage(this, '#suggestion-error')
      }
    } finally {
      this._busy = false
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
